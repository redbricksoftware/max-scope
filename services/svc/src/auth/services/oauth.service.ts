import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { AuthProviderENUM, type PlatformENUM } from '@max-scope/shared-dto';
import { AuthService, type IssuedSessionResult } from './auth.service.js';

const GOOGLE_JWKS_URL = new URL('https://www.googleapis.com/oauth2/v3/certs');
const APPLE_JWKS_URL = new URL('https://appleid.apple.com/auth/keys');

export interface OAuthTokenVerifier {
  verifyGoogleIdToken(idToken: string): Promise<JWTPayload>;
  verifyAppleIdToken(idToken: string): Promise<JWTPayload>;
}

interface PendingExchangeEntry {
  session: IssuedSessionResult;
  codeChallenge: string;
  expiresAt: number;
}

/**
 * Handles Google OIDC + Apple Sign-In (native JWKS verification for iOS/Android
 * + HMAC-signed state + PKCE one-time code exchange for Desktop/Web).
 */
@Injectable()
export class OAuthService {
  private readonly stateSecret: string;
  private readonly exchangeStore = new Map<string, PendingExchangeEntry>();
  private readonly googleJwks = createRemoteJWKSet(GOOGLE_JWKS_URL);
  private readonly appleJwks = createRemoteJWKSet(APPLE_JWKS_URL);
  private verifierOverride?: OAuthTokenVerifier;

  constructor(private readonly authService: AuthService) {
    this.stateSecret =
      process.env.OAUTH_STATE_SECRET ?? 'dev-oauth-state-secret-change-in-production-min-32';
  }

  /** Test hook for injecting deterministic JWKS verification without network calls. */
  setVerifierOverride(verifier: OAuthTokenVerifier | undefined): void {
    this.verifierOverride = verifier;
  }

  signState(provider: AuthProviderENUM.GOOGLE | AuthProviderENUM.APPLE, payload: Record<string, string>): string {
    const body = Buffer.from(
      JSON.stringify({ ...payload, provider, exp: Date.now() + 10 * 60 * 1000 }),
      'utf8',
    ).toString('base64url');
    const sig = createHmac('sha256', `${this.stateSecret}:${provider}`)
      .update(body)
      .digest('base64url');
    return `${body}.${sig}`;
  }

  verifyState(
    provider: AuthProviderENUM.GOOGLE | AuthProviderENUM.APPLE,
    state: string,
  ): Record<string, string> {
    const parts = state.split('.');
    if (parts.length !== 2) {
      throw new BadRequestException('Invalid OAuth state.');
    }
    const [body, sig] = parts;
    const expected = createHmac('sha256', `${this.stateSecret}:${provider}`)
      .update(body)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
      throw new UnauthorizedException('OAuth state signature mismatch.');
    }
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (decoded.provider !== provider || Number(decoded.exp) < Date.now()) {
      throw new UnauthorizedException('OAuth state expired or provider mismatch.');
    }
    return decoded as Record<string, string>;
  }

  buildGoogleAuthorizeUrl(params: { redirectTarget: string; codeChallenge: string }): string {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const redirectUri = process.env.GOOGLE_REDIRECT_URI;
    if (!clientId || !redirectUri) {
      throw new BadRequestException('Google OAuth is not configured on this server.');
    }
    const state = this.signState(AuthProviderENUM.GOOGLE, params);
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', 'openid email profile');
    url.searchParams.set('state', state);
    return url.toString();
  }

  buildAppleAuthorizeUrl(params: { redirectTarget: string; codeChallenge: string }): string {
    const clientId = process.env.APPLE_WEB_SERVICE_ID ?? process.env.APPLE_CLIENT_ID;
    const redirectUri = process.env.APPLE_REDIRECT_URI;
    if (!clientId || !redirectUri) {
      throw new BadRequestException('Apple Sign-In is not configured on this server.');
    }
    const state = this.signState(AuthProviderENUM.APPLE, params);
    const url = new URL('https://appleid.apple.com/auth/authorize');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('response_type', 'code id_token');
    url.searchParams.set('response_mode', 'form_post');
    url.searchParams.set('scope', 'name email');
    url.searchParams.set('state', state);
    return url.toString();
  }

  async verifyGoogleNative(input: {
    idToken: string;
    platform?: PlatformENUM;
    deviceName?: string;
  }): Promise<IssuedSessionResult> {
    const payload = this.verifierOverride
      ? await this.verifierOverride.verifyGoogleIdToken(input.idToken)
      : (
          await jwtVerify(input.idToken, this.googleJwks, {
            issuer: ['https://accounts.google.com', 'accounts.google.com'],
            audience: process.env.GOOGLE_CLIENT_ID || undefined,
          })
        ).payload;

    if (!payload.sub) {
      throw new UnauthorizedException('Google ID token missing subject.');
    }

    return this.authService.signInOrLinkOAuthIdentity({
      provider: AuthProviderENUM.GOOGLE,
      providerSubject: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : null,
      emailVerified: Boolean(payload.email_verified),
      displayName: typeof payload.name === 'string' ? payload.name : 'Google Explorer',
      avatarUrl: typeof payload.picture === 'string' ? payload.picture : undefined,
      platform: input.platform,
      deviceName: input.deviceName,
    });
  }

  async verifyAppleNative(input: {
    idToken: string;
    fullName?: string;
    nonce?: string;
    platform?: PlatformENUM;
    deviceName?: string;
  }): Promise<IssuedSessionResult> {
    const payload = this.verifierOverride
      ? await this.verifierOverride.verifyAppleIdToken(input.idToken)
      : (
          await jwtVerify(input.idToken, this.appleJwks, {
            issuer: 'https://appleid.apple.com',
            audience: process.env.APPLE_CLIENT_ID || undefined,
          })
        ).payload;

    if (!payload.sub) {
      throw new UnauthorizedException('Apple identity token missing subject.');
    }
    if (input.nonce && payload.nonce !== input.nonce) {
      throw new UnauthorizedException('Apple identity token nonce mismatch.');
    }

    const emailVerified =
      payload.email_verified === true || payload.email_verified === 'true';

    return this.authService.signInOrLinkOAuthIdentity({
      provider: AuthProviderENUM.APPLE,
      providerSubject: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : null,
      emailVerified,
      displayName: input.fullName?.trim() || 'Apple Explorer',
      platform: input.platform,
      deviceName: input.deviceName,
    });
  }

  createOneTimeExchangeCode(session: IssuedSessionResult, codeChallenge: string): string {
    const code = randomBytes(32).toString('base64url');
    this.exchangeStore.set(code, {
      session,
      codeChallenge,
      expiresAt: Date.now() + 2 * 60 * 1000,
    });
    return code;
  }

  consumeExchangeCode(code: string, codeVerifier: string): IssuedSessionResult {
    const entry = this.exchangeStore.get(code);
    this.exchangeStore.delete(code);
    if (!entry || entry.expiresAt < Date.now()) {
      throw new UnauthorizedException('OAuth exchange code is invalid or expired.');
    }
    const derivedChallenge = createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');
    if (derivedChallenge !== entry.codeChallenge) {
      throw new UnauthorizedException('PKCE code verifier mismatch.');
    }
    return entry.session;
  }
}
