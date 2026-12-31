import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  OrgQuestConfigEntity,
  QuestEntity,
  QuestShareLinkEntity,
  QuestStepProgressEntity,
} from '../entities/index.js';
import { DomainEventEmitter } from '../shared/events/domain-event-emitter.js';
import { QuestsController } from './quests.controller.js';
import { QuestsService } from './quests.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      QuestEntity,
      OrgQuestConfigEntity,
      QuestStepProgressEntity,
      QuestShareLinkEntity,
    ]),
  ],
  controllers: [QuestsController],
  providers: [QuestsService, DomainEventEmitter],
  exports: [QuestsService],
})
export class QuestsModule {}
