import type {
  AuthProviderENUM,
  OrganizationTypeENUM,
  PlanTierENUM,
  PlatformENUM,
  RoleENUM,
} from '../enums/index.js';

export interface AuthUserViewDTO {
  id: string;
  email: string | null;
  emailVerified: boolean;
  displayName: string;
  avatarUrl?: string;
  linkedProviders: AuthProviderENUM[];
  activeOrganizationId: string;
  activeOrganizationName: string;
  activeOrganizationType: OrganizationTypeENUM;
  activeRole: RoleENUM;
  planTier: PlanTierENUM;
  isExplorerDevice: boolean;
  explorerProfileId?: string;
}

export interface AuthTokenResponseDTO {
  accessToken: string;
  refreshToken?: string;
  expiresInSeconds: number;
  user: AuthUserViewDTO;
}

export interface RegisterPasswordDTO {
  email: string;
  password: string;
  displayName: string;
  platform?: PlatformENUM;
  deviceName?: string;
}

export interface LoginPasswordDTO {
  email: string;
  password: string;
  platform?: PlatformENUM;
  deviceName?: string;
}

export interface RefreshTokenDTO {
  refreshToken?: string;
}

export interface ClassroomJoinDTO {
  code: string;
  nickname: string;
  avatarEmoji?: string;
  platform?: PlatformENUM;
  deviceName?: string;
}

export interface OAuthExchangeDTO {
  code: string;
  codeVerifier: string;
  platform?: PlatformENUM;
  deviceName?: string;
}

export interface OAuthNativeTokenDTO {
  idToken: string;
  fullName?: string;
  nonce?: string;
  platform?: PlatformENUM;
  deviceName?: string;
}
