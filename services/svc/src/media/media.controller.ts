import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import {
  PermissionENUM,
  type CompleteUploadRequestDTO,
  type CreateUploadUrlRequestDTO,
} from '@max-scope/shared-dto';
import { RequirePermissions } from '../auth/decorators/auth.decorators.js';
import { MediaService } from './media.service.js';

@Controller('v1/organizations/:orgId/media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @RequirePermissions(PermissionENUM.MEDIA_UPLOAD)
  @Post('upload-url')
  createUploadUrl(@Param('orgId') orgId: string, @Body() body: CreateUploadUrlRequestDTO) {
    return this.media.createUploadUrl(orgId, body);
  }

  @RequirePermissions(PermissionENUM.MEDIA_UPLOAD)
  @Post(':id/complete')
  completeUpload(
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @Body() body: CompleteUploadRequestDTO,
  ) {
    return this.media.completeUpload(orgId, id, body);
  }

  @RequirePermissions(PermissionENUM.MEDIA_READ)
  @Get(':id/url')
  getDownloadUrl(@Param('orgId') orgId: string, @Param('id') id: string) {
    return this.media.getSignedDownloadUrl(orgId, id);
  }

  @RequirePermissions(PermissionENUM.MEDIA_DELETE)
  @Delete(':id')
  deleteMedia(@Param('orgId') orgId: string, @Param('id') id: string) {
    return this.media.deleteMedia(orgId, id);
  }
}
