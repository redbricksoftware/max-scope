import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import {
  AgeLevelENUM,
  type ClassroomJoinCodeDTO,
  type ExplorerProfileDTO,
  type OrganizationTypeENUM,
  type OrganizationViewDTO,
  type PlanTierENUM,
  type RoleENUM,
} from '@max-scope/shared-dto';
import {
  ClassroomJoinCodeEntity,
  ExplorerProfileEntity,
  OrganizationEntity,
  OrganizationMembershipEntity,
} from '../entities/index.js';
import { DomainEventEmitter } from '../shared/events/domain-event-emitter.js';

const JOIN_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateJoinCode(length = 6): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += JOIN_CODE_ALPHABET[bytes[i] % JOIN_CODE_ALPHABET.length];
  }
  return out;
}

@Injectable()
export class OrganizationsService {
  constructor(
    @InjectRepository(OrganizationEntity)
    private readonly orgsRepo: Repository<OrganizationEntity>,
    @InjectRepository(OrganizationMembershipEntity)
    private readonly membershipsRepo: Repository<OrganizationMembershipEntity>,
    @InjectRepository(ExplorerProfileEntity)
    private readonly profilesRepo: Repository<ExplorerProfileEntity>,
    @InjectRepository(ClassroomJoinCodeEntity)
    private readonly joinCodesRepo: Repository<ClassroomJoinCodeEntity>,
    private readonly events: DomainEventEmitter,
  ) {}

  async getOrganization(orgId: string, role: RoleENUM): Promise<OrganizationViewDTO> {
    const org = await this.orgsRepo.findOne({ where: { id: orgId } });
    if (!org) throw new NotFoundException('Organization not found.');
    return {
      id: org.id,
      name: org.name,
      type: org.type as OrganizationTypeENUM,
      planTier: org.planTier as PlanTierENUM,
      storageQuotaBytes: org.storageQuotaBytes,
      storageUsedBytes: org.storageUsedBytes,
      role,
      createdAt: org.createdAt.toISOString(),
    };
  }

  async updateOrganization(orgId: string, patch: { name?: string }): Promise<OrganizationEntity> {
    const org = await this.orgsRepo.findOne({ where: { id: orgId } });
    if (!org) throw new NotFoundException('Organization not found.');
    if (patch.name !== undefined) {
      const name = patch.name.trim();
      if (!name) throw new BadRequestException('Organization name cannot be empty.');
      org.name = name;
    }
    const saved = await this.orgsRepo.save(org);
    this.events.emit('organization.updated', { organizationId: org.id });
    return saved;
  }

  async listExplorerProfiles(orgId: string): Promise<ExplorerProfileDTO[]> {
    const rows = await this.profilesRepo.find({
      where: { organizationId: orgId },
      order: { createdAt: 'ASC' },
    });
    return rows.map((r) => ({
      id: r.id,
      organizationId: r.organizationId,
      displayName: r.displayName,
      avatarEmoji: r.avatarEmoji,
      ageLevel: r.ageLevel as AgeLevelENUM,
      dailyAiLimit: r.dailyAiLimit,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async createExplorerProfile(
    orgId: string,
    actorUserId: string,
    input: { displayName: string; avatarEmoji?: string; ageLevel?: AgeLevelENUM; dailyAiLimit?: number | null },
  ): Promise<ExplorerProfileDTO> {
    const name = input.displayName.trim();
    if (!name) throw new BadRequestException('Explorer display name is required.');
    const saved = await this.profilesRepo.save(
      this.profilesRepo.create({
        organizationId: orgId,
        displayName: name.slice(0, 60),
        avatarEmoji: input.avatarEmoji?.trim() || '🔬',
        ageLevel: input.ageLevel ?? AgeLevelENUM.INVESTIGATOR,
        dailyAiLimit: input.dailyAiLimit ?? null,
        createdByUserId: actorUserId,
      }),
    );
    return {
      id: saved.id,
      organizationId: saved.organizationId,
      displayName: saved.displayName,
      avatarEmoji: saved.avatarEmoji,
      ageLevel: saved.ageLevel as AgeLevelENUM,
      dailyAiLimit: saved.dailyAiLimit,
      createdAt: saved.createdAt.toISOString(),
    };
  }

  async listJoinCodes(orgId: string): Promise<ClassroomJoinCodeDTO[]> {
    const rows = await this.joinCodesRepo.find({
      where: { organizationId: orgId },
      order: { createdAt: 'DESC' },
    });
    return rows.map((r) => this.toJoinCodeDto(r));
  }

  async createJoinCode(
    orgId: string,
    input: { expiresInDays?: number; maxDevices?: number; assignedQuestPackIds?: string[] },
  ): Promise<ClassroomJoinCodeDTO> {
    const expiresInDays = Math.min(Math.max(input.expiresInDays ?? 30, 1), 365);
    const maxDevices = Math.min(Math.max(input.maxDevices ?? 30, 1), 200);
    const saved = await this.joinCodesRepo.save(
      this.joinCodesRepo.create({
        organizationId: orgId,
        code: generateJoinCode(6),
        expiresAt: new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000),
        maxDevices,
        devicesUsed: 0,
        assignedQuestPackIds: input.assignedQuestPackIds ?? [],
        revokedAt: null,
      }),
    );
    this.events.emit('classroom.join_code_created', {
      organizationId: orgId,
      entityId: saved.id,
    });
    return this.toJoinCodeDto(saved);
  }

  async revokeJoinCode(orgId: string, joinCodeId: string): Promise<{ ok: true }> {
    const row = await this.joinCodesRepo.findOne({
      where: { id: joinCodeId, organizationId: orgId },
    });
    if (!row) throw new NotFoundException('Join code not found.');
    row.revokedAt = new Date();
    await this.joinCodesRepo.save(row);
    return { ok: true };
  }

  private toJoinCodeDto(r: ClassroomJoinCodeEntity): ClassroomJoinCodeDTO {
    return {
      id: r.id,
      organizationId: r.organizationId,
      code: r.code,
      expiresAt: r.expiresAt.toISOString(),
      maxDevices: r.maxDevices,
      devicesUsed: r.devicesUsed,
      assignedQuestPackIds: r.assignedQuestPackIds,
      revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
    };
  }
}
