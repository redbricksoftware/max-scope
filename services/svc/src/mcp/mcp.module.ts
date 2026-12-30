import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { McpAuditLogEntity } from '../entities/index.js';
import { QuestsModule } from '../quests/quests.module.js';
import { TokenSvcModule } from '../token-svc/token-svc.module.js';
import { McpController } from './mcp.controller.js';
import { McpService } from './mcp.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([McpAuditLogEntity]),
    QuestsModule,
    TokenSvcModule,
  ],
  controllers: [McpController],
  providers: [McpService],
  exports: [McpService],
})
export class McpModule {}
