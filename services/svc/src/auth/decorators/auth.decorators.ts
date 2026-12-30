import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { PermissionENUM, RoleENUM } from '@max-scope/shared-dto/enums';

export const IS_PUBLIC_KEY = 'isPublic';
export const REQUIRED_PERMISSIONS_KEY = 'requiredPermissions';

export interface AuthenticatedPrincipal {
  userId: string;
  email: string | null;
  organizationId: string;
  role: RoleENUM;
  permissions: PermissionENUM[];
  isPlatformAdmin: boolean;
  isExplorerDevice: boolean;
  explorerProfileId?: string;
  tokenVersion: number;
}

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const RequirePermissions = (
  ...permissions: PermissionENUM[]
) => SetMetadata(REQUIRED_PERMISSIONS_KEY, permissions);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedPrincipal => {
    const req = ctx.switchToHttp().getRequest<{ user: AuthenticatedPrincipal }>();
    return req.user;
  },
);
