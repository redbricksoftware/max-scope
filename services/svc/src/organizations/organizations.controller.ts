import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { PermissionENUM, type AgeLevelENUM } from '@max-scope/shared-dto';
import {
  CurrentUser,
  RequirePermissions,
  type AuthenticatedPrincipal,
} from '../auth/decorators/auth.decorators.js';
import { OrganizationsService } from './organizations.service.js';

@Controller('v1/organizations/:orgId')
export class OrganizationsController {
  constructor(private readonly orgs: OrganizationsService) {}

  @RequirePermissions(PermissionENUM.ORG_READ)
  @Get()
  getOrg(
    @Param('orgId') orgId: string,
    @CurrentUser() user: AuthenticatedPrincipal,
  ) {
    return this.orgs.getOrganization(orgId, user.role);
  }

  @RequirePermissions(PermissionENUM.ORG_UPDATE)
  @Patch()
  updateOrg(@Param('orgId') orgId: string, @Body() body: { name?: string }) {
    return this.orgs.updateOrganization(orgId, body);
  }

  @RequirePermissions(PermissionENUM.ORG_MANAGE_PROFILES)
  @Get('profiles')
  listProfiles(@Param('orgId') orgId: string) {
    return this.orgs.listExplorerProfiles(orgId);
  }

  @RequirePermissions(PermissionENUM.ORG_MANAGE_PROFILES)
  @Post('profiles')
  createProfile(
    @Param('orgId') orgId: string,
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body()
    body: {
      displayName: string;
      avatarEmoji?: string;
      ageLevel?: AgeLevelENUM;
      dailyAiLimit?: number | null;
    },
  ) {
    return this.orgs.createExplorerProfile(orgId, user.userId, body);
  }

  @RequirePermissions(PermissionENUM.ORG_MANAGE_JOIN_CODES)
  @Get('join-codes')
  listJoinCodes(@Param('orgId') orgId: string) {
    return this.orgs.listJoinCodes(orgId);
  }

  @RequirePermissions(PermissionENUM.ORG_MANAGE_JOIN_CODES)
  @Post('join-codes')
  createJoinCode(
    @Param('orgId') orgId: string,
    @Body()
    body: { expiresInDays?: number; maxDevices?: number; assignedQuestPackIds?: string[] },
  ) {
    return this.orgs.createJoinCode(orgId, body);
  }

  @RequirePermissions(PermissionENUM.ORG_MANAGE_JOIN_CODES)
  @Delete('join-codes/:codeId')
  revokeJoinCode(@Param('orgId') orgId: string, @Param('codeId') codeId: string) {
    return this.orgs.revokeJoinCode(orgId, codeId);
  }
}
