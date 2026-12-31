import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('users')
export class UserEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true, where: '"email" IS NOT NULL' })
  @Column({ type: 'text', nullable: true })
  email: string | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'email_verified_at' })
  emailVerifiedAt: Date | null;

  @Column({ type: 'text', nullable: true, name: 'password_hash' })
  passwordHash: string | null;

  @Column({ type: 'text', name: 'display_name' })
  displayName: string;

  @Column({ type: 'text', nullable: true, name: 'avatar_url' })
  avatarUrl: string | null;

  @Column({ type: 'int', default: 0, name: 'token_version' })
  tokenVersion: number;

  @Column({ type: 'text', default: 'active' })
  status: 'active' | 'suspended' | 'deleted';

  @Column({ type: 'boolean', default: false, name: 'is_platform_admin' })
  isPlatformAdmin: boolean;

  @Column({ type: 'text', nullable: true, name: 'password_reset_token_hash' })
  passwordResetTokenHash: string | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'password_reset_expires_at' })
  passwordResetExpiresAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt: Date;

  @DeleteDateColumn({ type: 'timestamptz', nullable: true, name: 'deleted_at' })
  deletedAt: Date | null;
}

@Entity('user_identities')
@Index(['provider', 'providerSubject'], { unique: true })
export class UserIdentityEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid', name: 'user_id' })
  userId: string;

  @Column({ type: 'text' })
  provider: string;

  @Column({ type: 'text', name: 'provider_subject' })
  providerSubject: string;

  @Column({ type: 'text', nullable: true, name: 'provider_email' })
  providerEmail: string | null;

  @Column({ type: 'text', nullable: true, name: 'apple_refresh_token_encrypted' })
  appleRefreshTokenEncrypted: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'linked_at' })
  linkedAt: Date;
}

@Entity('refresh_token_sessions')
export class RefreshTokenSessionEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid', name: 'user_id' })
  userId: string;

  @Index({ unique: true })
  @Column({ type: 'text', name: 'token_hash' })
  tokenHash: string;

  @Index()
  @Column({ type: 'uuid', name: 'family_id' })
  familyId: string;

  @Column({ type: 'int', name: 'token_version' })
  tokenVersion: number;

  @Column({ type: 'text', default: 'web' })
  platform: string;

  @Column({ type: 'text', nullable: true, name: 'device_name' })
  deviceName: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'explorer_profile_id' })
  explorerProfileId: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'organization_id' })
  organizationId: string | null;

  @Column({ type: 'timestamptz', name: 'expires_at' })
  expiresAt: Date;

  @Column({ type: 'timestamptz', nullable: true, name: 'revoked_at' })
  revokedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'last_used_at' })
  lastUsedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt: Date;
}

@Entity('roles')
export class RoleEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column({ type: 'text' })
  name: string;

  @Column({ type: 'text', default: '' })
  description: string;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  permissions: string[];
}

@Entity('organizations')
export class OrganizationEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  name: string;

  @Column({ type: 'text', default: 'personal' })
  type: string;

  @Index()
  @Column({ type: 'uuid', name: 'owner_user_id' })
  ownerUserId: string;

  @Column({ type: 'text', default: 'free_starter', name: 'plan_tier' })
  planTier: string;

  @Column({ type: 'text', nullable: true, name: 'token_svc_org_id' })
  tokenSvcOrgId: string | null;

  @Column({ type: 'bigint', default: '262144000', name: 'storage_quota_bytes' })
  storageQuotaBytes: string;

  @Column({ type: 'bigint', default: '0', name: 'storage_used_bytes' })
  storageUsedBytes: string;

  @Column({ type: 'boolean', default: false, name: 'trial_granted' })
  trialGranted: boolean;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt: Date;
}

@Entity('organization_memberships')
@Index(['organizationId', 'userId'], { unique: true })
export class OrganizationMembershipEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId: string;

  @Index()
  @Column({ type: 'uuid', name: 'user_id' })
  userId: string;

  @Column({ type: 'text', name: 'role_name' })
  roleName: string;

  @Column({ type: 'text', default: 'active' })
  status: 'active' | 'invited' | 'removed';

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt: Date;
}

@Entity('explorer_profiles')
export class ExplorerProfileEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId: string;

  @Column({ type: 'text', name: 'display_name' })
  displayName: string;

  @Column({ type: 'text', default: '🔬', name: 'avatar_emoji' })
  avatarEmoji: string;

  @Column({ type: 'text', default: '10-13', name: 'age_level' })
  ageLevel: string;

  @Column({ type: 'int', nullable: true, name: 'daily_ai_limit' })
  dailyAiLimit: number | null;

  @Column({ type: 'uuid', nullable: true, name: 'created_by_user_id' })
  createdByUserId: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt: Date;
}

@Entity('classroom_join_codes')
export class ClassroomJoinCodeEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId: string;

  @Index({ unique: true })
  @Column({ type: 'text' })
  code: string;

  @Column({ type: 'timestamptz', name: 'expires_at' })
  expiresAt: Date;

  @Column({ type: 'int', default: 30, name: 'max_devices' })
  maxDevices: number;

  @Column({ type: 'int', default: 0, name: 'devices_used' })
  devicesUsed: number;

  @Column({ type: 'jsonb', default: () => "'[]'", name: 'assigned_quest_pack_ids' })
  assignedQuestPackIds: string[];

  @Column({ type: 'timestamptz', nullable: true, name: 'revoked_at' })
  revokedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt: Date;
}
