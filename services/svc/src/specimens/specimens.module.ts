import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SpecimenEntity } from '../entities/index.js';
import { QuestsModule } from '../quests/quests.module.js';
import { SpecimensController } from './specimens.controller.js';
import { SpecimensService } from './specimens.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([SpecimenEntity]), QuestsModule],
  controllers: [SpecimensController],
  providers: [SpecimensService],
  exports: [SpecimensService],
})
export class SpecimensModule {}
