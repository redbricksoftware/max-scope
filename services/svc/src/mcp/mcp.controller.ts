import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { PermissionENUM } from '@max-scope/shared-dto';
import {
  CurrentUser,
  RequirePermissions,
  type AuthenticatedPrincipal,
} from '../auth/decorators/auth.decorators.js';
import { McpService } from './mcp.service.js';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: {
    name?: string;
    arguments?: Record<string, unknown>;
  };
}

/**
 * Streamable JSON-RPC MCP endpoint (`POST /v1/mcp`) exposing Educator and
 * Platform Admin tools behind JWT RBAC guards.
 */
@Controller('v1/mcp')
export class McpController {
  constructor(private readonly mcp: McpService) {}

  @RequirePermissions(PermissionENUM.MCP_EDUCATOR)
  @HttpCode(HttpStatus.OK)
  @Post()
  async handleRpc(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() rpc: JsonRpcRequest,
  ) {
    const id = rpc.id ?? null;

    if (rpc.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: this.mcp.listToolsForPrincipal(principal) },
      };
    }

    if (rpc.method === 'tools/call' && rpc.params?.name) {
      const result = await this.mcp.invokeTool(
        principal,
        rpc.params.name,
        rpc.params.arguments ?? {},
      );
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result) }],
        },
      };
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Unsupported MCP method: ${rpc.method}` },
    };
  }
}
