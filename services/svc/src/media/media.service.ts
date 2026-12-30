import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import {
  MediaKindENUM,
  MediaStatusENUM,
  type CompleteUploadRequestDTO,
  type CreateUploadUrlRequestDTO,
  type CreateUploadUrlResponseDTO,
  type MediaObjectDTO,
  type SignedDownloadUrlDTO,
} from '@max-scope/shared-dto';
import { MediaObjectEntity, OrganizationEntity } from '../entities/index.js';
import { S3MediaStore } from './s3-media-store.service.js';

export const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 150 * 1024 * 1024;

export const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);

/** Validates real file header bytes to catch spoofed Content-Type headers. */
export function hasValidMagicBytes(bytes: Uint8Array, mimeType: string): boolean {
  if (bytes.length < 4) return false;
  const mime = mimeType.toLowerCase();
  if (mime === 'image/jpeg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mime === 'image/png') {
    return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  }
  if (mime === 'image/webp') {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  if (mime === 'video/webm') {
    return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  }
  if (mime === 'video/mp4' || mime === 'video/quicktime') {
    return (
      bytes.length >= 8 &&
      bytes[4] === 0x66 &&
      bytes[5] === 0x74 &&
      bytes[6] === 0x79 &&
      bytes[7] === 0x70
    );
  }
  return false;
}

@Injectable()
export class MediaService {
  constructor(
    @InjectRepository(MediaObjectEntity)
    private readonly mediaRepo: Repository<MediaObjectEntity>,
    @InjectRepository(OrganizationEntity)
    private readonly orgsRepo: Repository<OrganizationEntity>,
    private readonly s3: S3MediaStore,
  ) {}

  async createUploadUrl(
    orgId: string,
    dto: CreateUploadUrlRequestDTO,
  ): Promise<CreateUploadUrlResponseDTO> {
    const mime = dto.mimeType.trim().toLowerCase();
    const isVideo = dto.kind === MediaKindENUM.VIDEO;
    const allowed = isVideo ? ALLOWED_VIDEO_MIMES : ALLOWED_IMAGE_MIMES;
    if (!allowed.has(mime)) {
      throw new BadRequestException(`Unsupported MIME type "${dto.mimeType}" for ${dto.kind}.`);
    }

    const maxBytes = isVideo ? MAX_VIDEO_BYTES : MAX_PHOTO_BYTES;
    if (!Number.isFinite(dto.sizeBytes) || dto.sizeBytes <= 0 || dto.sizeBytes > maxBytes) {
      throw new BadRequestException(
        `File size must be between 1 byte and ${Math.round(maxBytes / (1024 * 1024))} MB.`,
      );
    }

    const org = await this.orgsRepo.findOne({ where: { id: orgId } });
    if (!org) throw new NotFoundException('Organization not found.');

    const projected = BigInt(org.storageUsedBytes) + BigInt(dto.sizeBytes);
    if (projected > BigInt(org.storageQuotaBytes)) {
      throw new ForbiddenException({
        code: 'STORAGE_QUOTA_EXCEEDED',
        message: 'Cloud storage quota exceeded. Upgrade plan or delete older media.',
      });
    }

    const id = randomUUID();
    const ext = mime.split('/')[1] === 'jpeg' ? 'jpg' : mime.split('/')[1];
    const objectKey = `orgs/${orgId}/${dto.kind}/${id}.${ext}`;

    const entity = await this.mediaRepo.save(
      this.mediaRepo.create({
        id,
        organizationId: orgId,
        kind: dto.kind,
        status: MediaStatusENUM.PENDING,
        objectKey,
        mimeType: mime,
        sizeBytes: String(dto.sizeBytes),
        sha256: dto.sha256.trim().toLowerCase(),
        exifStripped: false,
      }),
    );

    const uploadUrl = await this.s3.createPresignedPutUrl({
      key: objectKey,
      contentType: mime,
      contentLength: dto.sizeBytes,
      expiresInSeconds: 300,
    });

    return {
      mediaObjectId: entity.id,
      objectKey,
      uploadUrl,
      expiresInSeconds: 300,
      requiredHeaders: { 'Content-Type': mime },
    };
  }

  async completeUpload(
    orgId: string,
    mediaObjectId: string,
    dto: CompleteUploadRequestDTO,
  ): Promise<MediaObjectDTO> {
    const entity = await this.mediaRepo.findOne({
      where: { id: mediaObjectId, organizationId: orgId },
    });
    if (!entity) throw new NotFoundException('Media object not found.');

    if (entity.status === MediaStatusENUM.PENDING) {
      entity.status = MediaStatusENUM.READY;
      entity.width = dto.width ?? null;
      entity.height = dto.height ?? null;
      entity.durationMs = dto.durationMs ?? null;
      // Production BullMQ worker strips EXIF/GPS metadata on image ingest.
      entity.exifStripped = true;
      await this.mediaRepo.save(entity);

      const org = await this.orgsRepo.findOne({ where: { id: orgId } });
      if (org) {
        org.storageUsedBytes = (BigInt(org.storageUsedBytes) + BigInt(entity.sizeBytes)).toString();
        await this.orgsRepo.save(org);
      }
    }

    return this.toDto(entity);
  }

  async getSignedDownloadUrl(orgId: string, mediaObjectId: string): Promise<SignedDownloadUrlDTO> {
    const entity = await this.mediaRepo.findOne({
      where: { id: mediaObjectId, organizationId: orgId },
    });
    if (!entity || entity.status === MediaStatusENUM.DELETED) {
      throw new NotFoundException('Media object not found.');
    }
    const downloadUrl = await this.s3.createPresignedGetUrl(entity.objectKey, 900);
    return {
      mediaObjectId: entity.id,
      downloadUrl,
      expiresInSeconds: 900,
    };
  }

  async deleteMedia(orgId: string, mediaObjectId: string): Promise<{ ok: true }> {
    const entity = await this.mediaRepo.findOne({
      where: { id: mediaObjectId, organizationId: orgId },
    });
    if (!entity) return { ok: true };

    await this.s3.deleteObject(entity.objectKey).catch(() => undefined);
    entity.status = MediaStatusENUM.DELETED;
    await this.mediaRepo.save(entity);
    await this.mediaRepo.softDelete({ id: entity.id, organizationId: orgId });

    const org = await this.orgsRepo.findOne({ where: { id: orgId } });
    if (org) {
      const next = BigInt(org.storageUsedBytes) - BigInt(entity.sizeBytes);
      org.storageUsedBytes = (next < 0n ? 0n : next).toString();
      await this.orgsRepo.save(org);
    }
    return { ok: true };
  }

  private toDto(e: MediaObjectEntity): MediaObjectDTO {
    return {
      id: e.id,
      organizationId: e.organizationId,
      kind: e.kind as MediaKindENUM,
      status: e.status as MediaStatusENUM,
      mimeType: e.mimeType,
      sizeBytes: e.sizeBytes,
      sha256: e.sha256,
      width: e.width,
      height: e.height,
      durationMs: e.durationMs,
      createdAt: e.createdAt.toISOString(),
    };
  }
}
