import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  PermissionENUM,
  type ImportQuestsRequestDTO,
  type QuestCategoryENUM,
  type QuestDifficultyENUM,
  type QuestV2,
  type QuestWorkspaceConfig,
} from '@max-scope/shared-dto';
import {
  CurrentUser,
  Public,
  RequirePermissions,
  type AuthenticatedPrincipal,
} from '../auth/decorators/auth.decorators.js';
import { QuestsService } from './quests.service.js';

@Controller('v1')
export class QuestsController {
  constructor(private readonly quests: QuestsService) {}

  @Public()
  @Get('quests/library')
  getLibrary(
    @Query('category') category?: QuestCategoryENUM,
    @Query('difficulty') difficulty?: QuestDifficultyENUM,
    @Query('locale') locale?: string,
  ) {
    return { quests: this.quests.getLibrary({ category, difficulty, locale }) };
  }

  @Public()
  @Get('quests/shared/:code')
  getShared(@Param('code') code: string) {
    return this.quests.getSharedQuest(code);
  }

  @RequirePermissions(PermissionENUM.QUEST_READ)
  @Get('organizations/:orgId/quests')
  listOrgQuests(
    @Param('orgId') orgId: string,
    @CurrentUser() user: AuthenticatedPrincipal,
    @Query('locale') locale?: string,
  ) {
    const explorerKey = user.explorerProfileId ?? 'org-shared';
    return this.quests.listOrgQuests(orgId, explorerKey, locale);
  }

  @RequirePermissions(PermissionENUM.QUEST_CREATE)
  @Post('organizations/:orgId/quests')
  createQuest(
    @Param('orgId') orgId: string,
    @Body() body: Partial<QuestV2> & { title: string; steps: QuestV2['steps'] },
  ) {
    return this.quests.upsertQuest(orgId, body);
  }

  @RequirePermissions(PermissionENUM.QUEST_DELETE)
  @Delete('organizations/:orgId/quests/:questKey')
  deleteQuest(@Param('orgId') orgId: string, @Param('questKey') questKey: string) {
    return this.quests.deleteQuest(orgId, questKey);
  }

  @RequirePermissions(PermissionENUM.QUEST_IMPORT_EXPORT)
  @Post('organizations/:orgId/quests/import')
  importQuests(@Param('orgId') orgId: string, @Body() body: ImportQuestsRequestDTO) {
    return this.quests.importQuests(orgId, body);
  }

  @RequirePermissions(PermissionENUM.QUEST_IMPORT_EXPORT)
  @Get('organizations/:orgId/quests/export')
  async exportQuests(
    @Param('orgId') orgId: string,
    @Query('format') format: 'json' | 'csv' = 'json',
    @Res() res: Response,
  ) {
    const out = await this.quests.exportQuests(orgId, format === 'csv' ? 'csv' : 'json');
    res.setHeader('Content-Type', out.contentType);
    res.send(out.body);
  }

  @RequirePermissions(PermissionENUM.QUEST_READ)
  @Get('organizations/:orgId/quests/config')
  getConfig(@Param('orgId') orgId: string) {
    return this.quests.getConfig(orgId);
  }

  @RequirePermissions(PermissionENUM.QUEST_CONFIGURE)
  @Put('organizations/:orgId/quests/config')
  updateConfig(
    @Param('orgId') orgId: string,
    @Body() body: Partial<QuestWorkspaceConfig>,
  ) {
    return this.quests.updateConfig(orgId, body);
  }

  @RequirePermissions(PermissionENUM.QUEST_PROGRESS_WRITE)
  @Put('organizations/:orgId/quests/:questId/steps/:stepId/progress')
  setProgress(
    @Param('orgId') orgId: string,
    @Param('questId') questId: string,
    @Param('stepId') stepId: string,
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body() body: { completed: boolean; specimenId?: string; verifiedByAI?: boolean },
  ) {
    return this.quests.setStepProgress({
      organizationId: orgId,
      questId,
      stepId,
      explorerKey: user.explorerProfileId ?? 'org-shared',
      completed: Boolean(body.completed),
      specimenId: body.specimenId,
      verifiedByAI: body.verifiedByAI,
    });
  }

  @RequirePermissions(PermissionENUM.QUEST_SHARE)
  @Post('organizations/:orgId/quests/:questId/share')
  createShare(@Param('orgId') orgId: string, @Param('questId') questId: string) {
    return this.quests.createShareLink(orgId, questId);
  }
}
