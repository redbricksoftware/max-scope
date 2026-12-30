import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  ClassroomJoinCodeEntity,
  ExplorerProfileEntity,
  OrganizationEntity,
  OrganizationMembershipEntity,
} from '../entities/index.js';
import { DomainEventEmitter } from '../shared/events/domain-event-emitter.js';
import { OrganizationsController } from './organizations.controller.js';
import { OrganizationsService } from './organizations.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      OrganizationEntity,
      OrganizationMembershipEntity,
      ExplorerProfileEntity,
      ClassroomJoinCodeEntity,
    ]),
  ],
  controllers: [OrganizationsController],
  providers: [OrganizationsService, DomainEventEmitter],
  exports: [OrganizationsService],
})
export class OrganizationsModule {}
