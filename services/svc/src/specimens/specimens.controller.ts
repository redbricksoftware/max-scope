import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import {
  PermissionENUM,
  type SpecimenDTO,
  type SyncPushRequestDTO,
} from '@max-scope/shared-dto';
import { RequirePermissions } from '../auth/decorators/auth.decorators.js';
import { SpecimensService } from './specimens.service.js';

@Controller('v1/organizations/:orgId')
export class SpecimensController {
  constructor(private readonly specimens: SpecimensService) {}

  @RequirePermissions(PermissionENUM.SPECIMEN_READ)
  @Get('specimens')
  list(
    @Param('orgId') orgId: string,
    @Query('type') type?: 'photo' | 'video',
    @Query('search') search?: string,
    @Query('aiIdentifiedOnly') aiIdentifiedOnly?: string,
  ) {
    return this.specimens.list(orgId, {
      type,
      search,
      aiIdentifiedOnly: aiIdentifiedOnly === 'true',
    });
  }

  @RequirePermissions(PermissionENUM.SPECIMEN_READ)
  @Get('specimens/:id')
  getOne(@Param('orgId') orgId: string, @Param('id') id: string) {
    return this.specimens.getById(orgId, id);
  }

  @RequirePermissions(PermissionENUM.SPECIMEN_WRITE)
  @Put('specimens/:id')
  upsert(
    @Param('orgId') orgId: string,
    @Param('id') id: string,
    @Body() body: Partial<SpecimenDTO>,
  ) {
    return this.specimens.upsert(orgId, { ...body, id });
  }

  @RequirePermissions(PermissionENUM.SPECIMEN_DELETE)
  @Delete('specimens/:id')
  delete(@Param('orgId') orgId: string, @Param('id') id: string) {
    return this.specimens.softDelete(orgId, id);
  }

  @RequirePermissions(PermissionENUM.SYNC_READ)
  @Get('sync')
  pullDelta(@Param('orgId') orgId: string, @Query('cursor') cursor?: string) {
    return this.specimens.pullDelta(orgId, cursor);
  }

  @RequirePermissions(PermissionENUM.SYNC_WRITE)
  @Post('sync/push')
  pushDelta(@Param('orgId') orgId: string, @Body() body: SyncPushRequestDTO) {
    return this.specimens.pushDelta(orgId, body);
  }
}
