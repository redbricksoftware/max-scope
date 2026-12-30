import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiRequestLogEntity, ExplorerProfileEntity } from '../entities/index.js';
import { TokenSvcModule } from '../token-svc/token-svc.module.js';
import { AiModelFactory } from './ai-model.factory.js';
import { HostedAiController } from './hosted-ai.controller.js';
import { HostedAiService } from './hosted-ai.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([AiRequestLogEntity, ExplorerProfileEntity]),
    TokenSvcModule,
  ],
  controllers: [HostedAiController],
  providers: [AiModelFactory, HostedAiService],
  exports: [HostedAiService],
})
export class AiModule {}
