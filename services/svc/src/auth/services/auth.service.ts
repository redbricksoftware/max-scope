import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { zxcvbn, zxcvbnOptions } from '@zxcvbn-ts/core';
import * as zxcvbnCommonPackage from '@zxcvbn-ts/language-common';
import * as zxcvbnEnPackage from '@zxcvbn-ts/language-en';
import argon2 from 'argon2';
import type { Repository } from 'typeorm';
import {
  AuthProviderENUM,
  OrganizationTypeENUM,
  PlanTierENUM,
  PlatformENUM,
  RoleENUM,
  type AuthTokenResponseDTO,
  type AuthUserViewDTO,
  type ClassroomJoinDTO,
  type LoginPasswordDTO,
  type RegisterPasswordDTO,
} from '@max-scope/shared-dto';
import {
  ClassroomJoinCodeEntity,
  ExplorerProfileEntity,
  OrganizationEntity,
  OrganizationMembershipEntity,
  RefreshTokenSessionEntity,
  UserEntity,
  UserIdentityEntity,
} from '../../entities/index.js';
import { DomainEventEmitter } from '../../shared/events/domain-event-emitter.js';
import type { AuthenticatedPrincipal } from '../decorators/auth.decorators.js';
import { getPermissionsForRole } from '../rbac-matrix.js';

zxcvbnOptions.setOptions({
  translations: zxcvbnEnPackage.translations,
  graphs: zxcvbnCommonPackage.adjacencyGraphs,
  dictionary: {
    ...zxcvbnCommonPackage.dictionary,
    ...zxcvbnEnPackage.dictionary,
  },
});

const ACCESS_TTL_SECONDS = 15 * 60;
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const RESET_TTL_MS = 60 * 60 * 1000;

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function hashRefreshToken(token: string, secret: string): string {
  return createHmac('sha256', secret).update(token).digest('hex');
}

export function verifyPasswordStrength(password: string, email?: string): void {
  if (!password || password.length < 8) {
    throw new BadRequestException('Password must be at least 8 characters long.');
  }
  const result = zxcvbn(password, email ? [email] : []);
  if (result.score < 2) {
    throw new BadRequestException(
      'Password is too weak. Try adding words, numbers, or symbols.',
    );
  }
}

export interface IssuedSessionResult extends AuthTokenResponseDTO {
  rawRefreshToken: string;
}

@Injectable()
export class AuthService {
  private readonly refreshSecret: string;

  constructor(
    @InjectRepository(UserEntity)
    private readonly usersRepo: Repository<UserEntity>,
    @InjectRepository(UserIdentityEntity)
    private readonly identitiesRepo: Repository<UserIdentityEntity>,
    @InjectRepository(RefreshTokenSessionEntity)
    private readonly sessionsRepo: Repository<RefreshTokenSessionEntity>,
    @InjectRepository(OrganizationEntity)
    private readonly orgsRepo: Repository<OrganizationEntity>,
    @InjectRepository(OrganizationMembershipEntity)
    private readonly membershipsRepo: Repository<OrganizationMembershipEntity>,
    @InjectRepository(ExplorerProfileEntity)
    private readonly profilesRepo: Repository<ExplorerProfileEntity>,
    @InjectRepository(ClassroomJoinCodeEntity)
    private readonly joinCodesRepo: Repository<ClassroomJoinCodeEntity>,
    private readonly jwtService: JwtService,
    private readonly events: DomainEventEmitter,
  ) {
    this.refreshSecret =
      process.env.JWT_REFRESH_SECRET ?? 'dev-refresh-secret-change-in-production-min-32-chars';
  }

  async registerWithPassword(dto: RegisterPasswordDTO): Promise<IssuedSessionResult> {
    const email = dto.email.trim().toLowerCase();
    const displayName = dto.displayName.trim();
    if (!email || !email.includes('@')) {
      throw new BadRequestException('Please enter a valid email address.');
    }
    if (!displayName) {
      throw new BadRequestException('Display name is required.');
    }
    verifyPasswordStrength(dto.password, email);

    const existing = await this.usersRepo.findOne({ where: { email } });
    if (existing) {
      throw new ConflictException('An account with that email already exists.');
    }

    const passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });
    const user = await this.usersRepo.save(
      this.usersRepo.create({
        email,
        displayName,
        passwordHash,
        emailVerifiedAt: null,
        status: 'active',
        isPlatformAdmin: false,
        tokenVersion: 0,
      }),
    );

    await this.identitiesRepo.save(
      this.identitiesRepo.create({
        userId: user.id,
        provider: AuthProviderENUM.PASSWORD,
        providerSubject: user.id,
        providerEmail: email,
      }),
    );

    const org = await this.createPersonalOrgForUser(user);
    this.events.emit('auth.registered', {
      organizationId: org.id,
      actorUserId: user.id,
      entityId: user.id,
      metadata: { provider: AuthProviderENUM.PASSWORD },
    });

    return this.issueSession({
      user,
      org,
      role: RoleENUM.ORG_OWNER,
      platform: dto.platform ?? PlatformENUM.WEB,
      deviceName: dto.deviceName,
      isExplorerDevice: false,
    });
  }

  async loginWithPassword(dto: LoginPasswordDTO): Promise<IssuedSessionResult> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.usersRepo.findOne({ where: { email } });
    if (!user || !user.passwordHash || user.status !== 'active') {
      throw new UnauthorizedException('Invalid email or password.');
    }

    const valid = await argon2.verify(user.passwordHash, dto.password);
    if (!valid) {
      throw new UnauthorizedException('Invalid email or password.');
    }

    const { org, role } = await this.resolveDefaultOrgForUser(user);
    this.events.emit('auth.logged_in', {
      organizationId: org.id,
      actorUserId: user.id,
      metadata: { provider: AuthProviderENUM.PASSWORD },
    });

    return this.issueSession({
      user,
      org,
      role,
      platform: dto.platform ?? PlatformENUM.WEB,
      deviceName: dto.deviceName,
      isExplorerDevice: false,
    });
  }

  /**
   * Verified-email OAuth linking rule:
   * - If `(provider, subject)` already exists, sign into that user.
   * - Else if an account with `email` exists, only link when `emailVerified === true`
   *   (prevents account pre-hijacking attacks).
   * - Else create a new verified user + personal org.
   */
  async signInOrLinkOAuthIdentity(input: {
    provider: AuthProviderENUM.GOOGLE | AuthProviderENUM.APPLE;
    providerSubject: string;
    email: string | null;
    emailVerified: boolean;
    displayName: string;
    avatarUrl?: string;
    appleRefreshTokenEncrypted?: string;
    platform?: PlatformENUM;
    deviceName?: string;
  }): Promise<IssuedSessionResult> {
    const normalizedEmail = input.email ? input.email.trim().toLowerCase() : null;
    let user: UserEntity | null = null;

    const existingIdentity = await this.identitiesRepo.findOne({
      where: { provider: input.provider, providerSubject: input.providerSubject },
    });

    if (existingIdentity) {
      user = await this.usersRepo.findOne({ where: { id: existingIdentity.userId } });
      if (!user || user.status !== 'active') {
        throw new UnauthorizedException('Account is unavailable.');
      }
      if (input.appleRefreshTokenEncrypted) {
        existingIdentity.appleRefreshTokenEncrypted = input.appleRefreshTokenEncrypted;
        await this.identitiesRepo.save(existingIdentity);
      }
    } else {
      if (normalizedEmail) {
        const emailMatch = await this.usersRepo.findOne({ where: { email: normalizedEmail } });
        if (emailMatch) {
          if (!input.emailVerified) {
            throw new ConflictException(
              'An account with this email already exists. Verify your email or sign in with your original method to link.',
            );
          }
          user = emailMatch;
          if (!user.emailVerifiedAt) {
            user.emailVerifiedAt = new Date();
            await this.usersRepo.save(user);
          }
        }
      }

      if (!user) {
        user = await this.usersRepo.save(
          this.usersRepo.create({
            email: normalizedEmail,
            emailVerifiedAt: input.emailVerified ? new Date() : null,
            passwordHash: null,
            displayName: input.displayName.trim() || 'Max-Scope Explorer',
            avatarUrl: input.avatarUrl ?? null,
            status: 'active',
            isPlatformAdmin: false,
            tokenVersion: 0,
          }),
        );
        await this.createPersonalOrgForUser(user);
        this.events.emit('auth.registered', {
          actorUserId: user.id,
          entityId: user.id,
          metadata: { provider: input.provider },
        });
      }

      await this.identitiesRepo.save(
        this.identitiesRepo.create({
          userId: user.id,
          provider: input.provider,
          providerSubject: input.providerSubject,
          providerEmail: normalizedEmail,
          appleRefreshTokenEncrypted: input.appleRefreshTokenEncrypted ?? null,
        }),
      );
    }

    const { org, role } = await this.resolveDefaultOrgForUser(user);
    return this.issueSession({
      user,
      org,
      role,
      platform: input.platform ?? PlatformENUM.WEB,
      deviceName: input.deviceName,
      isExplorerDevice: false,
    });
  }

  /**
   * COPPA-safe Classroom Join Code login: issues an Explorer-scoped JWT and
   * managed profile without requiring a student email address or password.
   */
  async joinClassroom(dto: ClassroomJoinDTO): Promise<IssuedSessionResult> {
    const code = dto.code.trim().toUpperCase();
    const nickname = dto.nickname.trim();
    if (!code || !nickname) {
      throw new BadRequestException('Join code and explorer nickname are required.');
    }

    const joinCode = await this.joinCodesRepo.findOne({ where: { code } });
    if (
      !joinCode ||
      joinCode.revokedAt ||
      joinCode.expiresAt.getTime() < Date.now()
    ) {
      throw new UnauthorizedException('Classroom join code is invalid or expired.');
    }
    if (joinCode.devicesUsed >= joinCode.maxDevices) {
      throw new ConflictException('This classroom join code has reached its device limit.');
    }

    const org = await this.orgsRepo.findOne({ where: { id: joinCode.organizationId } });
    if (!org) {
      throw new UnauthorizedException('Classroom not found.');
    }

    const profile = await this.profilesRepo.save(
      this.profilesRepo.create({
        organizationId: org.id,
        displayName: nickname.slice(0, 60),
        avatarEmoji: dto.avatarEmoji?.trim() || '🔬',
        ageLevel: '10-13',
        dailyAiLimit: 15,
      }),
    );

    const syntheticUser = await this.usersRepo.save(
      this.usersRepo.create({
        email: null,
        emailVerifiedAt: null,
        passwordHash: null,
        displayName: profile.displayName,
        status: 'active',
        isPlatformAdmin: false,
        tokenVersion: 0,
      }),
    );

    joinCode.devicesUsed += 1;
    await this.joinCodesRepo.save(joinCode);

    return this.issueSession({
      user: syntheticUser,
      org,
      role: RoleENUM.EXPLORER,
      platform: dto.platform ?? PlatformENUM.IOS,
      deviceName: dto.deviceName,
      isExplorerDevice: true,
      explorerProfileId: profile.id,
    });
  }

  /**
   * Rotating refresh token exchange with family-based replay detection.
   * Reusing an already-revoked token revokes the entire token family immediately.
   */
  async rotateRefreshToken(rawToken: string): Promise<IssuedSessionResult> {
    if (!rawToken?.trim()) {
      throw new UnauthorizedException('Missing refresh token.');
    }

    const tokenHash = hashRefreshToken(rawToken.trim(), this.refreshSecret);
    const session = await this.sessionsRepo.findOne({ where: { tokenHash } });
    if (!session) {
      throw new UnauthorizedException('Invalid refresh token.');
    }

    if (session.revokedAt) {
      // Replay detected — revoke every session in this family!
      await this.sessionsRepo.update(
        { familyId: session.familyId },
        { revokedAt: new Date() },
      );
      this.events.emit('auth.refresh_replay_detected', {
        actorUserId: session.userId,
        organizationId: session.organizationId ?? undefined,
        metadata: { familyId: session.familyId },
      });
      throw new UnauthorizedException('Refresh token reuse detected. Please sign in again.');
    }

    if (session.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException('Refresh token expired.');
    }

    const user = await this.usersRepo.findOne({ where: { id: session.userId } });
    if (!user || user.status !== 'active' || user.tokenVersion !== session.tokenVersion) {
      throw new UnauthorizedException('Session is no longer valid.');
    }

    session.revokedAt = new Date();
    session.lastUsedAt = new Date();
    await this.sessionsRepo.save(session);

    const { org, role } = session.organizationId
      ? {
          org: (await this.orgsRepo.findOne({ where: { id: session.organizationId } }))!,
          role: session.explorerProfileId
            ? RoleENUM.EXPLORER
            : (await this.resolveRoleInOrg(user.id, session.organizationId)) ?? RoleENUM.ORG_OWNER,
        }
      : await this.resolveDefaultOrgForUser(user);

    return this.issueSession({
      user,
      org,
      role,
      platform: (session.platform as PlatformENUM) ?? PlatformENUM.WEB,
      deviceName: session.deviceName ?? undefined,
      isExplorerDevice: Boolean(session.explorerProfileId),
      explorerProfileId: session.explorerProfileId ?? undefined,
      familyId: session.familyId,
    });
  }

  async logout(rawRefreshToken: string | undefined, userId?: string): Promise<void> {
    if (rawRefreshToken) {
      const tokenHash = hashRefreshToken(rawRefreshToken.trim(), this.refreshSecret);
      await this.sessionsRepo.update({ tokenHash }, { revokedAt: new Date() });
    } else if (userId) {
      await this.sessionsRepo.update({ userId }, { revokedAt: new Date() });
    }
  }

  async requestPasswordReset(email: string): Promise<{ resetToken?: string }> {
    const user = await this.usersRepo.findOne({ where: { email: email.trim().toLowerCase() } });
    if (!user) {
      return {};
    }
    const rawToken = randomBytes(32).toString('base64url');
    user.passwordResetTokenHash = sha256Hex(rawToken);
    user.passwordResetExpiresAt = new Date(Date.now() + RESET_TTL_MS);
    await this.usersRepo.save(user);
    this.events.emit('auth.password_reset_requested', {
      actorUserId: user.id,
      metadata: { email: user.email },
    });
    return process.env.NODE_ENV === 'production' ? {} : { resetToken: rawToken };
  }

  async resetPassword(rawToken: string, newPassword: string): Promise<void> {
    const hash = sha256Hex(rawToken);
    const user = await this.usersRepo.findOne({ where: { passwordResetTokenHash: hash } });
    if (
      !user ||
      !user.passwordResetExpiresAt ||
      user.passwordResetExpiresAt.getTime() < Date.now()
    ) {
      throw new BadRequestException('Reset token is invalid or expired.');
    }
    verifyPasswordStrength(newPassword, user.email ?? undefined);
    user.passwordHash = await argon2.hash(newPassword, { type: argon2.argon2id });
    user.passwordResetTokenHash = null;
    user.passwordResetExpiresAt = null;
    user.tokenVersion += 1;
    await this.usersRepo.save(user);
    await this.sessionsRepo.update({ userId: user.id }, { revokedAt: new Date() });
  }

  /**
   * Apple Guideline 5.1.1(v) compliant account deletion: revokes sessions,
   * anonymizes PII, emits `auth.account_deleted` so media/Apple revocation
   * handlers purge S3 objects and call Apple's `/auth/revoke`.
   */
  async deleteAccount(principal: AuthenticatedPrincipal): Promise<{ deleted: true }> {
    const user = await this.usersRepo.findOne({ where: { id: principal.userId } });
    if (!user) {
      return { deleted: true };
    }
    const identities = await this.identitiesRepo.find({ where: { userId: user.id } });
    const hasApple = identities.some((i) => i.provider === AuthProviderENUM.APPLE);

    user.email = null;
    user.passwordHash = null;
    user.displayName = 'Deleted User';
    user.avatarUrl = null;
    user.status = 'deleted';
    user.tokenVersion += 1;
    user.deletedAt = new Date();
    await this.usersRepo.save(user);

    await this.sessionsRepo.update({ userId: user.id }, { revokedAt: new Date() });
    await this.identitiesRepo.delete({ userId: user.id });

    this.events.emit('auth.account_deleted', {
      actorUserId: user.id,
      organizationId: principal.organizationId,
      metadata: { revokeApple: hasApple },
    });
    return { deleted: true };
  }

  async getCurrentUserView(principal: AuthenticatedPrincipal): Promise<AuthUserViewDTO> {
    const user = await this.usersRepo.findOne({ where: { id: principal.userId } });
    if (!user) {
      throw new UnauthorizedException('User not found.');
    }
    const org = await this.orgsRepo.findOne({ where: { id: principal.organizationId } });
    if (!org) {
      throw new UnauthorizedException('Organization not found.');
    }
    const identities = await this.identitiesRepo.find({ where: { userId: user.id } });
    return {
      id: user.id,
      email: user.email,
      emailVerified: Boolean(user.emailVerifiedAt),
      displayName: user.displayName,
      ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
      linkedProviders: principal.isExplorerDevice
        ? [AuthProviderENUM.CLASSROOM_CODE]
        : identities.map((i) => i.provider as AuthProviderENUM),
      activeOrganizationId: org.id,
      activeOrganizationName: org.name,
      activeOrganizationType: org.type as OrganizationTypeENUM,
      activeRole: principal.role,
      planTier: org.planTier as PlanTierENUM,
      isExplorerDevice: principal.isExplorerDevice,
      ...(principal.explorerProfileId ? { explorerProfileId: principal.explorerProfileId } : {}),
    };
  }

  async createPersonalOrgForUser(user: UserEntity): Promise<OrganizationEntity> {
    const org = await this.orgsRepo.save(
      this.orgsRepo.create({
        name: `${user.displayName}'s Lab`,
        type: OrganizationTypeENUM.PERSONAL,
        ownerUserId: user.id,
        planTier: PlanTierENUM.FREE_STARTER,
        storageQuotaBytes: String(250 * 1024 * 1024),
        storageUsedBytes: '0',
        trialGranted: false,
      }),
    );
    await this.membershipsRepo.save(
      this.membershipsRepo.create({
        organizationId: org.id,
        userId: user.id,
        roleName: RoleENUM.ORG_OWNER,
        status: 'active',
      }),
    );
    return org;
  }

  private async resolveDefaultOrgForUser(
    user: UserEntity,
  ): Promise<{ org: OrganizationEntity; role: RoleENUM }> {
    const membership = await this.membershipsRepo.findOne({
      where: { userId: user.id, status: 'active' },
      order: { createdAt: 'ASC' },
    });
    if (membership) {
      const org = await this.orgsRepo.findOne({ where: { id: membership.organizationId } });
      if (org) {
        return { org, role: membership.roleName as RoleENUM };
      }
    }
    const org = await this.createPersonalOrgForUser(user);
    return { org, role: RoleENUM.ORG_OWNER };
  }

  private async resolveRoleInOrg(userId: string, orgId: string): Promise<RoleENUM | null> {
    const membership = await this.membershipsRepo.findOne({
      where: { userId, organizationId: orgId, status: 'active' },
    });
    return membership ? (membership.roleName as RoleENUM) : null;
  }

  private async issueSession(input: {
    user: UserEntity;
    org: OrganizationEntity;
    role: RoleENUM;
    platform: PlatformENUM;
    deviceName?: string;
    isExplorerDevice: boolean;
    explorerProfileId?: string;
    familyId?: string;
  }): Promise<IssuedSessionResult> {
    const effectiveRole = input.user.isPlatformAdmin ? RoleENUM.PLATFORM_ADMIN : input.role;
    const principal: AuthenticatedPrincipal = {
      userId: input.user.id,
      email: input.user.email,
      organizationId: input.org.id,
      role: effectiveRole,
      permissions: getPermissionsForRole(effectiveRole),
      isPlatformAdmin: input.user.isPlatformAdmin,
      isExplorerDevice: input.isExplorerDevice,
      ...(input.explorerProfileId ? { explorerProfileId: input.explorerProfileId } : {}),
      tokenVersion: input.user.tokenVersion,
    };

    const accessToken = await this.jwtService.signAsync(principal, {
      expiresIn: ACCESS_TTL_SECONDS,
    });

    const rawRefreshToken = randomBytes(48).toString('base64url');
    const tokenHash = hashRefreshToken(rawRefreshToken, this.refreshSecret);
    const familyId = input.familyId ?? randomUUID();

    await this.sessionsRepo.save(
      this.sessionsRepo.create({
        userId: input.user.id,
        tokenHash,
        familyId,
        tokenVersion: input.user.tokenVersion,
        platform: input.platform,
        deviceName: input.deviceName ?? null,
        explorerProfileId: input.explorerProfileId ?? null,
        organizationId: input.org.id,
        expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
      }),
    );

    const identities = input.isExplorerDevice
      ? []
      : await this.identitiesRepo.find({ where: { userId: input.user.id } });

    return {
      accessToken,
      rawRefreshToken,
      expiresInSeconds: ACCESS_TTL_SECONDS,
      user: {
        id: input.user.id,
        email: input.user.email,
        emailVerified: Boolean(input.user.emailVerifiedAt),
        displayName: input.user.displayName,
        ...(input.user.avatarUrl ? { avatarUrl: input.user.avatarUrl } : {}),
        linkedProviders: input.isExplorerDevice
          ? [AuthProviderENUM.CLASSROOM_CODE]
          : identities.map((i) => i.provider as AuthProviderENUM),
        activeOrganizationId: input.org.id,
        activeOrganizationName: input.org.name,
        activeOrganizationType: input.org.type as OrganizationTypeENUM,
        activeRole: effectiveRole,
        planTier: input.org.planTier as PlanTierENUM,
        isExplorerDevice: input.isExplorerDevice,
        ...(input.explorerProfileId ? { explorerProfileId: input.explorerProfileId } : {}),
      },
    };
  }
}
