import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('quests')
@Index(['organizationId', 'questKey'], { unique: true, where: '"deleted_at" IS NULL' })
export class QuestEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId: string;

  @Column({ type: 'text', name: 'quest_key' })
  questKey: string;

  @Column({ type: 'text' })
  title: string;

  @Column({ type: 'text', default: '' })
  description: string;

  @Column({ type: 'text', default: '🔬', name: 'badge_emoji' })
  badgeEmoji: string;

  @Column({ type: 'text', name: 'badge_label' })
  badgeLabel: string;

  @Column({ type: 'text', nullable: true })
  category: string | null;

  @Column({ type: 'text', nullable: true })
  difficulty: string | null;

  @Column({ type: 'int', nullable: true, name: 'estimated_minutes' })
  estimatedMinutes: number | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  tags: string[];

  @Column({ type: 'text', nullable: true, name: 'safety_note' })
  safetyNote: string | null;

  @Column({ type: 'text', nullable: true })
  author: string | null;

  @Column({ type: 'text', default: 'cloud-org' })
  source: string;

  @Column({ type: 'text', nullable: true, name: 'pack_id' })
  packId: string | null;

  @Column({ type: 'int', default: 1 })
  version: number;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  steps: Array<{
    id: string;
    prompt: string;
    hint: string;
    sampleObjective?: string;
    magnificationTip?: string;
    lightingTip?: string;
    discussionQuestion?: string;
    referenceImageUrl?: string;
    required?: boolean;
  }>;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt: Date;

  @DeleteDateColumn({ type: 'timestamptz', nullable: true, name: 'deleted_at' })
  deletedAt: Date | null;
}

@Entity('org_quest_configs')
export class OrgQuestConfigEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId: string;

  @Column({ type: 'jsonb', default: () => "'[]'", name: 'hidden_quest_ids' })
  hiddenQuestIds: string[];

  @Column({ type: 'jsonb', default: () => "'[]'", name: 'pinned_quest_ids' })
  pinnedQuestIds: string[];

  @Column({ type: 'jsonb', default: () => "'[]'", name: 'custom_order' })
  customOrder: string[];

  @Column({ type: 'boolean', default: false, name: 'focus_assigned_only' })
  focusAssignedOnly: boolean;

  @Column({ type: 'boolean', default: true, name: 'allow_manual_checkoff' })
  allowManualCheckoff: boolean;

  @Column({ type: 'boolean', default: false, name: 'require_photo_for_completion' })
  requirePhotoForCompletion: boolean;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt: Date;
}

@Entity('quest_step_progress')
@Index(['organizationId', 'questId', 'stepId', 'explorerKey'], { unique: true })
export class QuestStepProgressEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId: string;

  @Column({ type: 'text', name: 'quest_id' })
  questId: string;

  @Column({ type: 'text', name: 'step_id' })
  stepId: string;

  @Column({ type: 'text', default: 'org-shared', name: 'explorer_key' })
  explorerKey: string;

  @Column({ type: 'boolean', default: false })
  completed: boolean;

  @Column({ type: 'timestamptz', nullable: true, name: 'completed_at' })
  completedAt: Date | null;

  @Column({ type: 'text', nullable: true, name: 'specimen_id' })
  specimenId: string | null;

  @Column({ type: 'boolean', default: false, name: 'verified_by_ai' })
  verifiedByAI: boolean;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt: Date;
}

@Entity('quest_share_links')
export class QuestShareLinkEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column({ type: 'text' })
  code: string;

  @Index()
  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId: string;

  @Column({ type: 'text', name: 'quest_id' })
  questId: string;

  @Column({ type: 'jsonb', name: 'quest_snapshot' })
  questSnapshot: Record<string, unknown>;

  @Column({ type: 'timestamptz', nullable: true, name: 'expires_at' })
  expiresAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt: Date;
}

@Entity('media_objects')
export class MediaObjectEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId: string;

  @Column({ type: 'text' })
  kind: string;

  @Column({ type: 'text', default: 'pending' })
  status: string;

  @Column({ type: 'text', name: 'object_key' })
  objectKey: string;

  @Column({ type: 'text', name: 'mime_type' })
  mimeType: string;

  @Column({ type: 'bigint', name: 'size_bytes' })
  sizeBytes: string;

  @Column({ type: 'text' })
  sha256: string;

  @Column({ type: 'int', nullable: true })
  width: number | null;

  @Column({ type: 'int', nullable: true })
  height: number | null;

  @Column({ type: 'int', nullable: true, name: 'duration_ms' })
  durationMs: number | null;

  @Column({ type: 'boolean', default: false, name: 'exif_stripped' })
  exifStripped: boolean;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt: Date;

  @DeleteDateColumn({ type: 'timestamptz', nullable: true, name: 'deleted_at' })
  deletedAt: Date | null;
}

@Entity('specimens')
export class SpecimenEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId: string;

  @Column({ type: 'uuid', nullable: true, name: 'explorer_profile_id' })
  explorerProfileId: string | null;

  @Column({ type: 'text' })
  type: 'photo' | 'video';

  @Column({ type: 'uuid', nullable: true, name: 'media_object_id' })
  mediaObjectId: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'thumbnail_media_object_id' })
  thumbnailMediaObjectId: string | null;

  @Column({ type: 'text', name: 'mime_type' })
  mimeType: string;

  @Column({ type: 'int', default: 0 })
  width: number;

  @Column({ type: 'int', default: 0 })
  height: number;

  @Column({ type: 'int', nullable: true, name: 'duration_ms' })
  durationMs: number | null;

  @Column({ type: 'text', default: '' })
  title: string;

  @Column({ type: 'text', default: '' })
  notes: string;

  @Column({ type: 'jsonb', nullable: true, name: 'ai_analysis' })
  aiAnalysis: Record<string, unknown> | null;

  @Column({ type: 'jsonb', default: () => "'[]'", name: 'chat_history' })
  chatHistory: Array<{ id: string; role: 'user' | 'assistant'; content: string; createdAt: string }>;

  @Column({ type: 'jsonb', default: () => "'[]'", name: 'quest_links' })
  questLinks: Array<{ questId: string; stepId: string }>;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt: Date;

  @DeleteDateColumn({ type: 'timestamptz', nullable: true, name: 'deleted_at' })
  deletedAt: Date | null;
}
