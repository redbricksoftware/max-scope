import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  AuthProviderENUM,
  PermissionENUM,
  type AuthTokenResponseDTO,
  type ClassroomJoinDTO,
  type LoginPasswordDTO,
  type OAuthExchangeDTO,
  type OAuthNativeTokenDTO,
  type RegisterPasswordDTO,
} from '@max-scope/shared-dto';
import {
  CurrentUser,
  Public,
  RequirePermissions,
  type AuthenticatedPrincipal,
} from '../decorators/auth.decorators.js';
import { AuthService, type IssuedSessionResult } from '../services/auth.service.js';
import { OAuthService } from '../services/oauth.service.js';

const REFRESH_COOKIE_NAME = 'ms_refresh';
const REFRESH_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function attachRefreshCookie(res: Response, rawRefreshToken: string, isWeb: boolean): AuthTokenResponseDTO['refreshToken'] {
  if (isWeb) {
    res.cookie(REFRESH_COOKIE_NAME, rawRefreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/v1/auth',
      maxAge: REFRESH_COOKIE_MAX_AGE_MS,
    });
    return undefined;
  }
  return rawRefreshToken;
}

function serializeSession(
  result: IssuedSessionResult,
  res: Response,
  isWeb: boolean,
): AuthTokenResponseDTO {
  const bodyRefresh = attachRefreshCookie(res, result.rawRefreshToken, isWeb);
  return {
    accessToken: result.accessToken,
    ...(bodyRefresh ? { refreshToken: bodyRefresh } : {}),
    expiresInSeconds: result.expiresInSeconds,
    user: result.user,
  };
}

@Controller('v1/auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly oauthService: OAuthService,
  ) {}

  @Public()
  @Post('register')
  async register(
    @Body() dto: RegisterPasswordDTO,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokenResponseDTO> {
    const result = await this.authService.registerWithPassword(dto);
    const isWeb = !dto.platform || dto.platform === 'web';
    return serializeSession(result, res, isWeb);
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('login')
  async login(
    @Body() dto: LoginPasswordDTO,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokenResponseDTO> {
    const result = await this.authService.loginWithPassword(dto);
    const isWeb = !dto.platform || dto.platform === 'web';
    return serializeSession(result, res, isWeb);
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('classroom/join')
  async joinClassroom(
    @Body() dto: ClassroomJoinDTO,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokenResponseDTO> {
    const result = await this.authService.joinClassroom(dto);
    const isWeb = dto.platform === 'web';
    return serializeSession(result, res, isWeb);
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('refresh')
  async refresh(
    @Req() req: Request & { cookies?: Record<string, string> },
    @Body() body: { refreshToken?: string },
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokenResponseDTO> {
    const cookieToken = req.cookies?.[REFRESH_COOKIE_NAME];
    const token = body?.refreshToken ?? cookieToken ?? '';
    const isWeb = Boolean(cookieToken && !body?.refreshToken);
    const result = await this.authService.rotateRefreshToken(token);
    return serializeSession(result, res, isWeb);
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('logout')
  async logout(
    @Req() req: Request & { cookies?: Record<string, string> },
    @Body() body: { refreshToken?: string },
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ ok: true }> {
    const token = body?.refreshToken ?? req.cookies?.[REFRESH_COOKIE_NAME];
    await this.authService.logout(token);
    res.clearCookie(REFRESH_COOKIE_NAME, { path: '/v1/auth' });
    return { ok: true };
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('forgot-password')
  async forgotPassword(@Body() body: { email: string }) {
    const out = await this.authService.requestPasswordReset(body.email ?? '');
    return { ok: true, ...out };
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('reset-password')
  async resetPassword(@Body() body: { token: string; newPassword: string }) {
    await this.authService.resetPassword(body.token ?? '', body.newPassword ?? '');
    return { ok: true };
  }

  @Public()
  @Get('oauth/google/start')
  googleStart(
    @Query('redirect') redirect: string,
    @Query('code_challenge') codeChallenge: string,
    @Res() res: Response,
  ) {
    const url = this.oauthService.buildGoogleAuthorizeUrl({
      redirectTarget: redirect || process.env.WEB_BASE_URL || 'http://localhost:5173',
      codeChallenge: codeChallenge || '',
    });
    res.redirect(url);
  }

  @Public()
  @Get('oauth/apple/start')
  appleStart(
    @Query('redirect') redirect: string,
    @Query('code_challenge') codeChallenge: string,
    @Res() res: Response,
  ) {
    const url = this.oauthService.buildAppleAuthorizeUrl({
      redirectTarget: redirect || process.env.WEB_BASE_URL || 'http://localhost:5173',
      codeChallenge: codeChallenge || '',
    });
    res.redirect(url);
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('oauth/google/native')
  async googleNative(
    @Body() dto: OAuthNativeTokenDTO,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokenResponseDTO> {
    const result = await this.oauthService.verifyGoogleNative(dto);
    return serializeSession(result, res, false);
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('oauth/apple/native')
  async appleNative(
    @Body() dto: OAuthNativeTokenDTO,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokenResponseDTO> {
    const result = await this.oauthService.verifyAppleNative(dto);
    return serializeSession(result, res, false);
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('oauth/exchange')
  async exchangeCode(
    @Body() dto: OAuthExchangeDTO,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokenResponseDTO> {
    const result = this.oauthService.consumeExchangeCode(dto.code, dto.codeVerifier);
    return serializeSession(result, res, dto.platform === 'web');
  }

  @RequirePermissions(PermissionENUM.ORG_READ)
  @Get('me')
  async me(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.authService.getCurrentUserView(principal);
  }

  @RequirePermissions(PermissionENUM.ORG_READ)
  @Delete('account')
  async deleteAccount(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.authService.deleteAccount(principal);
  }

  // Keep AuthProviderENUM imported for future callback handler expansion.
  protected readonly providers = [AuthProviderENUM.GOOGLE, AuthProviderENUM.APPLE];
}
