import type {
  AgeLevelENUM,
  OrganizationTypeENUM,
  PlanTierENUM,
  RoleENUM,
} from '../enums/index.js';

export interface OrganizationViewDTO {
  id: string;
  name: string;
  type: OrganizationTypeENUM;
  planTier: PlanTierENUM;
  storageQuotaBytes: string;
  storageUsedBytes: string;
  role: RoleENUM;
  createdAt: string;
}

export interface ExplorerProfileDTO {
  id: string;
  organizationId: string;
  displayName: string;
  avatarEmoji: string;
  ageLevel: AgeLevelENUM;
  dailyAiLimit: number | null;
  createdAt: string;
}

export interface ClassroomJoinCodeDTO {
  id: string;
  organizationId: string;
  code: string;
  expiresAt: string;
  maxDevices: number;
  devicesUsed: number;
  assignedQuestPackIds: string[];
  revokedAt: string | null;
}
