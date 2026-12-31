import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import {
  PermissionENUM,
  type FollowUpRequestDTO,
  type GenerateQuestRequestDTO,
  type IdentifySpecimenRequestDTO,
  type VerifyQuestStepRequestDTO,
} from '@max-scope/shared-dto';
import {
  CurrentUser,
  RequirePermissions,
  type AuthenticatedPrincipal,
} from '../auth/decorators/auth.decorators.js';
import { HostedAiService } from './hosted-ai.service.js';

@Controller('v1/organizations/:orgId/ai')
export class HostedAiController {
  constructor(private readonly ai: HostedAiService) {}

  @RequirePermissions(PermissionENUM.AI_IDENTIFY)
  @Get('models')
  getModels(@Param('orgId') orgId: string) {
    return this.ai.getModelsAndBalance(orgId);
  }

  @RequirePermissions(PermissionENUM.AI_IDENTIFY)
  @Post('identify')
  identify(
    @Param('orgId') orgId: string,
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body() body: IdentifySpecimenRequestDTO,
  ) {
    return this.ai.identifySpecimen(orgId, user.explorerProfileId, body);
  }

  @RequirePermissions(PermissionENUM.AI_FOLLOW_UP)
  @Post('follow-up')
  followUp(
    @Param('orgId') orgId: string,
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body() body: FollowUpRequestDTO,
  ) {
    return this.ai.followUpChat(orgId, user.explorerProfileId, body);
  }

  @RequirePermissions(PermissionENUM.AI_VERIFY_QUEST)
  @Post('verify-quest-step')
  verifyQuestStep(
    @Param('orgId') orgId: string,
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body() body: VerifyQuestStepRequestDTO,
  ) {
    return this.ai.verifyQuestStep(orgId, user.explorerProfileId, body);
  }

  @RequirePermissions(PermissionENUM.AI_GENERATE_QUEST)
  @Post('generate-quest')
  generateQuest(
    @Param('orgId') orgId: string,
    @Body() body: GenerateQuestRequestDTO,
  ) {
    return this.ai.generateQuest(orgId, body);
  }
}
