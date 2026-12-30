import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiModule } from './ai/ai.module.js';
import { AuthModule } from './auth/auth.module.js';
import { AccessTokenGuard, PermissionsRESTGuard } from './auth/guards/auth.guards.js';
import { BillingModule } from './billing/billing.module.js';
import { ENTITIES } from './entities/index.js';
import { HealthController } from './health/health.controller.js';
import { McpModule } from './mcp/mcp.module.js';
import { MediaModule } from './media/media.module.js';
import { OrganizationsModule } from './organizations/organizations.module.js';
import { QuestsModule } from './quests/quests.module.js';
import { SpecimensModule } from './specimens/specimens.module.js';
import { TokenSvcModule } from './token-svc/token-svc.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    EventEmitterModule.forRoot(),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url:
          config.get<string>('DATABASE_URL') ??
          'postgres://maxscope:maxscope_dev@localhost:5433/max_scope_svc',
        ssl: config.get<string>('DATABASE_SSL') === 'true' ? { rejectUnauthorized: true } : false,
        entities: [...ENTITIES],
        synchronize: false,
      }),
    }),
    AuthModule,
    OrganizationsModule,
    TokenSvcModule,
    QuestsModule,
    SpecimensModule,
    MediaModule,
    AiModule,
    BillingModule,
    McpModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AccessTokenGuard },
    { provide: APP_GUARD, useClass: PermissionsRESTGuard },
  ],
})
export class AppModule {}
