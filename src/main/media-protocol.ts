import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, relative } from 'node:path';
import { Readable } from 'node:stream';

export const MEDIA_PROTOCOL_SCHEME = 'maxscope-media';
export const MEDIA_PROTOCOL_HOST = 'file';

const MIME_BY_EXTENSION: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg'
};

const RAW_MEDIA_URL_REGEX = /^maxscope-media:\/\/([^/?#]*)\/([^?#]*)/i;
const RANGE_HEADER_REGEX = /^bytes=(\d*)-(\d*)$/i;

function getMimeType(fileName: string): string {
  return MIME_BY_EXTENSION[extname(fileName).toLowerCase()] ?? 'application/octet-stream';
}

function isErrnoCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code;
}

function createTextErrorResponse(status: number, message: string, extraHeaders?: Record<string, string>): Response {
  return new Response(message, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      ...extraHeaders
    }
  });
}

function parseByteRange(rangeHeader: string, totalSize: number): { start: number; end: number } | null {
  const match = RANGE_HEADER_REGEX.exec(rangeHeader.trim());
  if (!match) {
    return null;
  }

  const [, startRaw, endRaw] = match;
  if (!startRaw && !endRaw) {
    return null;
  }
  if (totalSize <= 0) {
    return null;
  }

  let start: number;
  let end: number;

  if (!startRaw) {
    const suffixLength = Number.parseInt(endRaw, 10);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
      return null;
    }
    start = Math.max(0, totalSize - suffixLength);
    end = totalSize - 1;
  } else if (!endRaw) {
    start = Number.parseInt(startRaw, 10);
    if (!Number.isFinite(start) || start < 0 || start >= totalSize) {
      return null;
    }
    end = totalSize - 1;
  } else {
    start = Number.parseInt(startRaw, 10);
    const requestedEnd = Number.parseInt(endRaw, 10);
    if (!Number.isFinite(start) || !Number.isFinite(requestedEnd) || start < 0 || start > requestedEnd) {
      return null;
    }
    if (start >= totalSize) {
      return null;
    }
    end = Math.min(requestedEnd, totalSize - 1);
  }

  if (start > end || end >= totalSize) {
    return null;
  }

  return { start, end };
}

/**
 * Handles `maxscope-media://file/<encodedName>` requests strictly within the
 * active workspace media directory, supporting HTTP Range streaming for video.
 */
export async function handleMediaRequest(
  request: Request,
  resolveMediaPath: (name: string) => string
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return createTextErrorResponse(405, 'Method not allowed');
  }

  const rawMatch = RAW_MEDIA_URL_REGEX.exec(request.url);
  if (!rawMatch) {
    return createTextErrorResponse(400, 'Malformed media URL');
  }

  const [, rawHost, rawPath] = rawMatch;
  if (rawHost.toLowerCase() !== MEDIA_PROTOCOL_HOST) {
    return createTextErrorResponse(403, 'Forbidden media host');
  }

  const rawName = rawPath.replace(/^\/+/, '');
  if (!rawName) {
    return createTextErrorResponse(400, 'Missing media filename');
  }

  // Reject raw path separators before decoding so nested or traversal paths fail closed.
  if (rawName.includes('/') || rawName.includes('\\')) {
    return createTextErrorResponse(403, 'Forbidden media path');
  }

  let decodedName: string;
  try {
    decodedName = decodeURIComponent(rawName);
  } catch {
    return createTextErrorResponse(400, 'Invalid percent-encoding in media filename');
  }

  if (
    !decodedName ||
    decodedName === '.' ||
    decodedName === '..' ||
    decodedName.includes('\0') ||
    decodedName.includes('/') ||
    decodedName.includes('\\') ||
    basename(decodedName) !== decodedName
  ) {
    return createTextErrorResponse(403, 'Forbidden media path');
  }

  let filePath: string;
  try {
    filePath = resolveMediaPath(decodedName);
  } catch {
    return createTextErrorResponse(403, 'Forbidden media path');
  }

  let realMediaDir: string;
  let realFilePath: string;
  try {
    realMediaDir = await realpath(dirname(filePath));
    realFilePath = await realpath(filePath);
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT') || isErrnoCode(error, 'ENOTDIR')) {
      return createTextErrorResponse(404, 'Media file not found');
    }
    return createTextErrorResponse(500, 'Failed to read media file');
  }

  const relativeFromMediaDir = relative(realMediaDir, realFilePath);
  if (
    !relativeFromMediaDir ||
    relativeFromMediaDir.startsWith('..') ||
    isAbsolute(relativeFromMediaDir)
  ) {
    return createTextErrorResponse(403, 'Forbidden media path');
  }

  let fileStat;
  try {
    fileStat = await stat(realFilePath);
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT') || isErrnoCode(error, 'ENOTDIR')) {
      return createTextErrorResponse(404, 'Media file not found');
    }
    return createTextErrorResponse(500, 'Failed to read media file');
  }

  if (!fileStat.isFile()) {
    return createTextErrorResponse(403, 'Forbidden media path');
  }

  const totalSize = fileStat.size;
  const mimeType = getMimeType(decodedName);
  const rangeHeader = request.headers.get('range');

  if (rangeHeader) {
    const range = parseByteRange(rangeHeader, totalSize);
    if (!range) {
      return createTextErrorResponse(416, 'Range Not Satisfiable', {
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes */${totalSize}`
      });
    }

    const contentLength = range.end - range.start + 1;
    const headers = {
      'Content-Type': mimeType,
      'Accept-Ranges': 'bytes',
      'Content-Range': `bytes ${range.start}-${range.end}/${totalSize}`,
      'Content-Length': String(contentLength)
    };

    if (request.method === 'HEAD') {
      return new Response(null, { status: 206, headers });
    }

    const stream = Readable.toWeb(
      createReadStream(realFilePath, { start: range.start, end: range.end })
    ) as unknown as ConstructorParameters<typeof Response>[0];
    return new Response(stream, { status: 206, headers });
  }

  const headers = {
    'Content-Type': mimeType,
    'Accept-Ranges': 'bytes',
    'Content-Length': String(totalSize)
  };

  if (request.method === 'HEAD') {
    return new Response(null, { status: 200, headers });
  }

  const stream = Readable.toWeb(createReadStream(realFilePath)) as unknown as ConstructorParameters<
    typeof Response
  >[0];
  return new Response(stream, { status: 200, headers });
}
