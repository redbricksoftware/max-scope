import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { PermissionENUM, type QuestV2 } from '@max-scope/shared-dto';
import type { AuthenticatedPrincipal } from '../auth/decorators/auth.decorators.js';
import { McpAuditLogEntity } from '../entities/index.js';
import { QuestsService } from '../quests/quests.service.js';
import { redactSecrets } from '../shared/logger/app-logger.js';
import { TokenSvcClientService } from '../token-svc/token-svc-client.service.js';

export interface McpToolDefinition {
  name: string;
  description: string;
  requiredPermission: PermissionENUM;
  inputSchema: Record<string, unknown>;
}

export const MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'list_org_quests',
    description: 'List starter and organization quests with progress and workspace config.',
    requiredPermission: PermissionENUM.MCP_EDUCATOR,
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'create_quest',
    description: 'Create a custom microscope quest inside the active organization.',
    requiredPermission: PermissionENUM.MCP_EDUCATOR,
    inputSchema: {
      type: 'object',
      required: ['title', 'steps'],
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        badgeEmoji: { type: 'string' },
        badgeLabel: { type: 'string' },
        steps: { type: 'array' },
      },
    },
  },
  {
    name: 'set_classroom_focus_quests',
    description: 'Pin assigned quests and optionally enable Lab Focus Mode.',
    requiredPermission: PermissionENUM.MCP_EDUCATOR,
    inputSchema: {
      type: 'object',
      properties: {
        pinnedQuestIds: { type: 'array', items: { type: 'string' } },
        focusAssignedOnly: { type: 'boolean' },
      },
    },
  },
  {
    name: 'get_classroom_quest_progress',
    description: 'Get aggregated quest step completion rates across the classroom.',
    requiredPermission: PermissionENUM.MCP_EDUCATOR,
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_org_quota_status',
    description: 'Inspect an organization’s remaining hosted AI credit balance (Platform Admin only).',
    requiredPermission: PermissionENUM.MCP_PLATFORM_ADMIN,
    inputSchema: {
      type: 'object',
      required: ['organizationId'],
      properties: { organizationId: { type: 'string' } },
    },
  },
];

/**
 * Role-filtered MCP server service modeled on `kineticflux/svc/src/mcp` and
 * `token-svc`'s `McpModule`: enforces RBAC per tool and writes redacted audit logs.
 */
@Injectable()
export class McpService {
  constructor(
    private readonly quests: QuestsService,
    private readonly tokenSvc: TokenSvcClientService,
    @InjectRepository(McpAuditLogEntity)
    private readonly auditRepo: Repository<McpAuditLogEntity>,
  ) {}

  listToolsForPrincipal(principal: AuthenticatedPrincipal): McpToolDefinition[] {
    if (principal.isPlatformAdmin) {
      return [...MCP_TOOLS];
    }
    const granted = new Set<string>(principal.permissions);
    return MCP_TOOLS.filter((tool) => granted.has(tool.requiredPermission));
  }

  async invokeTool(
    principal: AuthenticatedPrincipal,
    toolName: string,
    args: Record<string, unknown> = {},
  ): Promise<unknown> {
    const start = Date.now();
    const tool = MCP_TOOLS.find((t) => t.name === toolName);
    if (!tool) {
      throw new ForbiddenException(`Unknown MCP tool: ${toolName}`);
    }
    const allowed =
      principal.isPlatformAdmin || principal.permissions.includes(tool.requiredPermission);
    if (!allowed) {
      await this.recordAudit(principal, toolName, args, false, 'Permission denied', Date.now() - start);
      throw new ForbiddenException(`Missing permission for MCP tool "${toolName}".`);
    }

    try {
      let output: unknown;
      switch (toolName) {
        case 'list_org_quests':
          output = await this.quests.listOrgQuests(principal.organizationId);
          break;
        case 'create_quest':
          output = await this.quests.upsertQuest(
            principal.organizationId,
            args as unknown as Partial<QuestV2> & { title: string; steps: QuestV2['steps'] },
          );
          break;
        case 'set_classroom_focus_quests':
          output = await this.quests.updateConfig(principal.organizationId, {
            ...(Array.isArray(args.pinnedQuestIds)
              ? { pinnedQuestIds: args.pinnedQuestIds.map(String) }
              : {}),
            ...(typeof args.focusAssignedOnly === 'boolean'
              ? { focusAssignedOnly: args.focusAssignedOnly }
              : {}),
          });
          break;
        case 'get_classroom_quest_progress':
          output = await this.quests.getClassroomProgressSummary(principal.organizationId);
          break;
        case 'get_org_quota_status': {
          const targetOrgId = String(args.organizationId ?? '');
          output = {
            organizationId: targetOrgId,
            ...(await this.tokenSvc.getCreditBalanceDisplay(targetOrgId)),
          };
          break;
        }
      }
      await this.recordAudit(principal, toolName, args, true, null, Date.now() - start);
      return output;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Tool execution error';
      await this.recordAudit(principal, toolName, args, false, msg, Date.now() - start);
      throw err;
    }
  }

  private async recordAudit(
    principal: AuthenticatedPrincipal,
    toolName: string,
    args: Record<string, unknown>,
    ok: boolean,
    errorMessage: string | null,
    latencyMs: number,
  ): Promise<void> {
    await this.auditRepo.save(
      this.auditRepo.create({
        organizationId: principal.organizationId ?? null,
        actorUserId: principal.userId ?? null,
        toolName,
        args: (redactSecrets(args) as Record<string, unknown>) ?? {},
        ok,
        errorMessage,
        latencyMs,
      }),
    );
  }
}
