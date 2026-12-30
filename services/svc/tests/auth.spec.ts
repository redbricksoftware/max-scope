import { describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  AuthProviderENUM,
  OrganizationTypeENUM,
  PermissionENUM,
  PlanTierENUM,
  RoleENUM,
} from '@max-scope/shared-dto';
import { AuthService } from '../src/auth/services/auth.service.js';
import { OAuthService } from '../src/auth/services/oauth.service.js';
import { PermissionsRESTGuard } from '../src/auth/guards/auth.guards.js';
import { getPermissionsForRole } from '../src/auth/rbac-matrix.js';
import { DomainEventEmitter } from '../src/shared/events/domain-event-emitter.js';
import { createHash, randomUUID } from 'node:crypto';

function createFakeRepo<T extends { id?: string }>() {
  const rows: T[] = [];
  return {
    rows,
    create: (data: Partial<T>) => ({ id: randomUUID(), createdAt: new Date(), updatedAt: new Date(), ...data } as unknown as T),
    save: async (data: T) => {
      const idx = rows.findIndex((r) => r.id === data.id);
      if (idx >= 0) {
        rows[idx] = data;
      } else {
        if (!data.id) data.id = randomUUID();
        rows.push(data);
      }
      return data;
    },
    findOne: async ({ where }: { where: Partial<T> }) => {
      return (
        rows.find((row) =>
          Object.entries(where).every(([k, v]) => (row as Record<string, unknown>)[k] === v),
        ) ?? null
      );
    },
    find: async ({ where }: { where?: Partial<T> }) => {
      if (!where) return [...rows];
      return rows.filter((row) =>
        Object.entries(where).every(([k, v]) => (row as Record<string, unknown>)[k] === v),
      );
    },
    update: async (criteria: Partial<T>, patch: Partial<T>) => {
      for (const row of rows) {
        const match = Object.entries(criteria).every(
          ([k, v]) => (row as Record<string, unknown>)[k] === v,
        );
        if (match) Object.assign(row, patch);
      }
    },
    delete: async (criteria: Partial<T>) => {
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        const match = Object.entries(criteria).every(
          ([k, v]) => (rows[i] as Record<string, unknown>)[k] === v,
        );
        if (match) rows.splice(i, 1);
      }
    },
  };
}

function buildAuthHarness() {
  const usersRepo = createFakeRepo<any>();
  const identitiesRepo = createFakeRepo<any>();
  const sessionsRepo = createFakeRepo<any>();
  const orgsRepo = createFakeRepo<any>();
  const membershipsRepo = createFakeRepo<any>();
  const profilesRepo = createFakeRepo<any>();
  const joinCodesRepo = createFakeRepo<any>();
  const jwtService = new JwtService({ secret: 'test-access-secret-1234567890-abcdef' });
  const events = new DomainEventEmitter({ emit: vi.fn() } as any);

  const authService = new AuthService(
    usersRepo as any,
    identitiesRepo as any,
    sessionsRepo as any,
    orgsRepo as any,
    membershipsRepo as any,
    profilesRepo as any,
    joinCodesRepo as any,
    jwtService,
    events,
  );
  const oauthService = new OAuthService(authService);

  return {
    authService,
    oauthService,
    usersRepo,
    identitiesRepo,
    sessionsRepo,
    orgsRepo,
    joinCodesRepo,
  };
}

describe('AuthService & OAuthService', () => {
  it('registers with Argon2id, rejects weak passwords, and authenticates login', async () => {
    const { authService } = buildAuthHarness();

    await expect(
      authService.registerWithPassword({
        email: 'weak@example.com',
        password: 'password123',
        displayName: 'Weak User',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const registered = await authService.registerWithPassword({
      email: 'teacher@example.com',
      password: 'Micro!Scope-99-Galaxy',
      displayName: 'Ms. Rivera',
    });
    expect(registered.accessToken).toBeTruthy();
    expect(registered.user.activeOrganizationType).toBe(OrganizationTypeENUM.PERSONAL);
    expect(registered.user.planTier).toBe(PlanTierENUM.FREE_STARTER);

    const loggedIn = await authService.loginWithPassword({
      email: 'teacher@example.com',
      password: 'Micro!Scope-99-Galaxy',
    });
    expect(loggedIn.user.id).toBe(registered.user.id);

    await expect(
      authService.loginWithPassword({
        email: 'teacher@example.com',
        password: 'WrongPassword!123',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rotates refresh tokens and revokes the entire family on replay', async () => {
    const { authService, sessionsRepo } = buildAuthHarness();
    const initial = await authService.registerWithPassword({
      email: 'replay@example.com',
      password: 'Micro!Scope-99-Galaxy',
      displayName: 'Replay Test',
    });

    const rotated = await authService.rotateRefreshToken(initial.rawRefreshToken);
    expect(rotated.rawRefreshToken).not.toBe(initial.rawRefreshToken);

    // Reusing initial revoked token triggers family revocation.
    await expect(authService.rotateRefreshToken(initial.rawRefreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(sessionsRepo.rows.every((s) => Boolean(s.revokedAt))).toBe(true);
  });

  it('enforces verified-email guard when linking Google/Apple identities', async () => {
    const { authService, oauthService } = buildAuthHarness();
    await authService.registerWithPassword({
      email: 'parent@example.com',
      password: 'Micro!Scope-99-Galaxy',
      displayName: 'Parent User',
    });

    oauthService.setVerifierOverride({
      verifyGoogleIdToken: async () => ({
        sub: 'google-sub-1',
        email: 'parent@example.com',
        email_verified: false,
        name: 'Unverified Google',
      }),
      verifyAppleIdToken: async () => ({
        sub: 'apple-sub-1',
        email: 'parent@example.com',
        email_verified: 'true',
      }),
    });

    await expect(
      oauthService.verifyGoogleNative({ idToken: 'fake-google' }),
    ).rejects.toBeInstanceOf(ConflictException);

    const linked = await oauthService.verifyAppleNative({
      idToken: 'fake-apple',
      fullName: 'Parent Apple',
    });
    expect(linked.user.linkedProviders).toContain(AuthProviderENUM.APPLE);
    expect(linked.user.linkedProviders).toContain(AuthProviderENUM.PASSWORD);
  });

  it('supports PKCE one-time exchange codes and classroom join codes', async () => {
    const { authService, oauthService, joinCodesRepo } = buildAuthHarness();
    const session = await authService.registerWithPassword({
      email: 'coach@example.com',
      password: 'Micro!Scope-99-Galaxy',
      displayName: 'Coach',
    });

    const verifier = 'verifier-secret-12345';
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const code = oauthService.createOneTimeExchangeCode(session, challenge);

    await expect(() => oauthService.consumeExchangeCode(code, 'wrong-verifier')).toThrow();
    // Single-use code must already be gone after failed attempt.
    await expect(() => oauthService.consumeExchangeCode(code, verifier)).toThrow();

    await joinCodesRepo.save(
      joinCodesRepo.create({
        organizationId: session.user.activeOrganizationId,
        code: 'ABC234',
        expiresAt: new Date(Date.now() + 60_000),
        maxDevices: 2,
        devicesUsed: 0,
        assignedQuestPackIds: [],
        revokedAt: null,
      }),
    );

    const explorer = await authService.joinClassroom({
      code: 'abc234',
      nickname: 'Maya',
    });
    expect(explorer.user.isExplorerDevice).toBe(true);
    expect(explorer.user.email).toBeNull();
    expect(explorer.user.activeRole).toBe(RoleENUM.EXPLORER);
  });

  it('denies routes missing permission metadata and blocks cross-org access', () => {
    const reflector = {
      getAllAndOverride: vi.fn((key: string): boolean | PermissionENUM[] | undefined => {
        if (key === 'isPublic') return false;
        if (key === 'requiredPermissions') return [];
        return undefined;
      }),
    };
    const guard = new PermissionsRESTGuard(reflector as any);
    const makeCtx = (orgId: string) =>
      ({
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({
          getRequest: () => ({
            params: { orgId },
            user: {
              organizationId: 'org-1',
              isPlatformAdmin: false,
              permissions: getPermissionsForRole(RoleENUM.EDUCATOR),
            },
          }),
        }),
      }) as any;

    expect(() => guard.canActivate(makeCtx('org-1'))).toThrow();

    reflector.getAllAndOverride.mockImplementation((key: string) => {
      if (key === 'isPublic') return false;
      if (key === 'requiredPermissions') return [PermissionENUM.QUEST_READ];
      return undefined;
    });

    expect(guard.canActivate(makeCtx('org-1'))).toBe(true);
    expect(() => guard.canActivate(makeCtx('org-2'))).toThrow();
  });
});
