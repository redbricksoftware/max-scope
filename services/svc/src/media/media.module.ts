import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MediaObjectEntity, OrganizationEntity } from '../entities/index.js';
import { MediaController } from './media.controller.js';
import { MediaService } from './media.service.js';
import { S3MediaStore } from './s3-media-store.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([MediaObjectEntity, OrganizationEntity])],
  controllers: [MediaController],
  providers: [S3MediaStore, MediaService],
  exports: [MediaService, S3MediaStore],
})
export class MediaModule {}
