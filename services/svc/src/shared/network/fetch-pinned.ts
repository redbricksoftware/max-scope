import dns from 'node:dns/promises';
import ipaddr from 'ipaddr.js';
import { Agent, fetch as undiciFetch, type RequestInit as UndiciRequestInit } from 'undici';
import { isProductionLike } from '../config/env-assertions.js';

const BLOCKED_RANGES = new Set([
  'unspecified',
  'broadcast',
  'multicast',
  'linkLocal',
  'loopback',
  'carrierGradeNat',
  'private',
  'uniqueLocal',
  'reserved',
]);

export function isBlockedIp(address: string): boolean {
  try {
    let parsed = ipaddr.parse(address);
    if (parsed.kind() === 'ipv6' && (parsed as ipaddr.IPv6).isIPv4MappedAddress()) {
      parsed = (parsed as ipaddr.IPv6).toIPv4Address();
    }
    return BLOCKED_RANGES.has(parsed.range());
  } catch {
    return true;
  }
}

export interface FetchPinnedOptions {
  allowPrivateTargets?: boolean;
  dnsLookup?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
}

/**
 * Single-DNS-resolution SSRF guard mirroring kineticflux's `fetchPinned`.
 * Resolves all A/AAAA records once, validates every IP against private/loopback/
 * link-local/metadata ranges, and pins the undici socket lookup to the validated IPs
 * (closing DNS-rebinding attacks).
 */
export async function fetchPinned(
  rawUrl: string,
  init: UndiciRequestInit = {},
  options: FetchPinnedOptions = {},
): Promise<Response> {
  const url = new URL(rawUrl);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`fetchPinned rejected unsupported protocol: ${url.protocol}`);
  }
  if (url.username || url.password) {
    throw new Error('fetchPinned rejected URL containing embedded credentials.');
  }

  const allowPrivate = Boolean(options.allowPrivateTargets) && !isProductionLike();
  const lookup =
    options.dnsLookup ?? ((hostname: string) => dns.lookup(hostname, { all: true, verbatim: true }));

  const resolved = await lookup(url.hostname);
  if (!resolved || resolved.length === 0) {
    throw new Error(`fetchPinned could not resolve host: ${url.hostname}`);
  }

  if (!allowPrivate) {
    for (const record of resolved) {
      if (isBlockedIp(record.address)) {
        throw new Error(`fetchPinned blocked private/disallowed IP for host "${url.hostname}".`);
      }
    }
  }

  const pinned = resolved[0];
  const agent = new Agent({
    connect: {
      lookup: (_host, _opts, cb) => {
        cb(null, pinned.address, pinned.family);
      },
    },
  });

  try {
    return (await undiciFetch(rawUrl, { ...init, dispatcher: agent })) as unknown as Response;
  } finally {
    await agent.close().catch(() => undefined);
  }
}
