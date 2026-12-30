import { Injectable, OnModuleDestroy } from '@nestjs/common';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/**
 * S3-compatible object store configured for **Cloudflare R2** in production
 * ($0 egress for microscope photo/video sync) and MinIO in local Docker dev.
 * Switching to AWS S3 is strictly an environment variable change.
 */
@Injectable()
export class S3MediaStore implements OnModuleDestroy {
  private readonly client: S3Client | null;
  private readonly bucket: string | null;

  constructor() {
    this.bucket = process.env.S3_BUCKET ?? null;
    if (!this.bucket) {
      this.client = null;
      return;
    }

    const endpoint = process.env.S3_ENDPOINT || undefined;
    const accessKeyId = process.env.S3_ACCESS_KEY_ID;
    const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;

    this.client = new S3Client({
      region: process.env.S3_REGION ?? 'auto',
      ...(endpoint
        ? {
            endpoint,
            forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
          }
        : {}),
      ...(accessKeyId && secretAccessKey
        ? { credentials: { accessKeyId, secretAccessKey } }
        : {}),
    });
  }

  onModuleDestroy(): void {
    this.client?.destroy();
  }

  isConfigured(): boolean {
    return this.client !== null && this.bucket !== null;
  }

  async createPresignedPutUrl(input: {
    key: string;
    contentType: string;
    contentLength: number;
    expiresInSeconds?: number;
  }): Promise<string> {
    if (!this.client || !this.bucket) {
      throw new Error('Object storage (S3_BUCKET) is not configured.');
    }
    const cmd = new PutObjectCommand({
      Bucket: this.bucket,
      Key: input.key,
      ContentType: input.contentType,
      ContentLength: input.contentLength,
    });
    return getSignedUrl(this.client, cmd, { expiresIn: input.expiresInSeconds ?? 300 });
  }

  async createPresignedGetUrl(key: string, expiresInSeconds = 900): Promise<string> {
    if (!this.client || !this.bucket) {
      throw new Error('Object storage (S3_BUCKET) is not configured.');
    }
    const cmd = new GetObjectCommand({ Bucket: this.bucket, Key: key });
    return getSignedUrl(this.client, cmd, { expiresIn: expiresInSeconds });
  }

  async deleteObject(key: string): Promise<void> {
    if (!this.client || !this.bucket) return;
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}
