import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { PermissionENUM } from '@max-scope/shared-dto/enums';
import {
  IS_PUBLIC_KEY,
  REQUIRED_PERMISSIONS_KEY,
  type AuthenticatedPrincipal,
} from '../decorators/auth.decorators.js';

export const ACCESS_TOKEN_SECRET_TOKEN = 'ACCESS_TOKEN_SECRET_TOKEN';

@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<{
      headers: Record<string, string | undefined>;
      user?: AuthenticatedPrincipal;
    }>();
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing bearer access token.');
    }

    const token = authHeader.slice(7).trim();
    try {
      const payload = await this.jwtService.verifyAsync<AuthenticatedPrincipal>(token);
      req.user = payload;
      return true;
    } catch {
      throw new UnauthorizedException('Invalid or expired access token.');
    }
  }
}

/**
 * Default-deny RBAC guard mirroring kineticflux's `PermissionsRESTGuard`.
 * Any non-@Public() route missing @RequirePermissions() metadata is denied.
 * Enforces org-path matching whenever `:orgId` is present in the route params.
 */
@Injectable()
export class PermissionsRESTGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const required = this.reflector.getAllAndOverride<PermissionENUM[]>(
      REQUIRED_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!required || required.length === 0) {
      throw new ForbiddenException('Route is missing permission metadata (default deny).');
    }

    const req = context.switchToHttp().getRequest<{
      user?: AuthenticatedPrincipal;
      params?: { orgId?: string };
    }>();
    const principal = req.user;
    if (!principal) {
      throw new UnauthorizedException('Authentication required.');
    }

    if (
      req.params?.orgId &&
      !principal.isPlatformAdmin &&
      principal.organizationId !== req.params.orgId
    ) {
      throw new ForbiddenException('Cross-organization access denied.');
    }

    if (principal.isPlatformAdmin) {
      return true;
    }

    const granted = new Set<string>(principal.permissions ?? []);
    const hasAll = required.every((perm) => granted.has(perm));
    if (!hasAll) {
      throw new ForbiddenException(`Missing required permission(s): ${required.join(', ')}`);
    }

    return true;
  }
}
