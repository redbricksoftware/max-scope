import type { MediaKindENUM, MediaStatusENUM } from '../enums/index.js';

export interface CreateUploadUrlRequestDTO {
  kind: MediaKindENUM;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  fileName?: string;
}

export interface CreateUploadUrlResponseDTO {
  mediaObjectId: string;
  objectKey: string;
  uploadUrl: string;
  expiresInSeconds: number;
  requiredHeaders: Record<string, string>;
}

export interface CompleteUploadRequestDTO {
  width?: number;
  height?: number;
  durationMs?: number;
}

export interface MediaObjectDTO {
  id: string;
  organizationId: string;
  kind: MediaKindENUM;
  status: MediaStatusENUM;
  mimeType: string;
  sizeBytes: string;
  sha256: string;
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
  createdAt: string;
}

export interface SignedDownloadUrlDTO {
  mediaObjectId: string;
  downloadUrl: string;
  expiresInSeconds: number;
}
