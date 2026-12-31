import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { DiscoveryModule } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  ClassroomJoinCodeEntity,
  ExplorerProfileEntity,
  OrganizationEntity,
  OrganizationMembershipEntity,
  RefreshTokenSessionEntity,
  RoleEntity,
  UserEntity,
  UserIdentityEntity,
} from '../entities/index.js';
import { assertSecretStrength } from '../shared/config/env-assertions.js';
import { DomainEventEmitter } from '../shared/events/domain-event-emitter.js';
import { AuthController } from './controllers/auth.controller.js';
import { AccessTokenGuard, PermissionsRESTGuard } from './guards/auth.guards.js';
import { AuthRouteAuditService } from './services/auth-route-audit.service.js';
import { AuthService } from './services/auth.service.js';
import { OAuthService } from './services/oauth.service.js';

const ENTITIES = [
  UserEntity,
  UserIdentityEntity,
  RefreshTokenSessionEntity,
  RoleEntity,
  OrganizationEntity,
  OrganizationMembershipEntity,
  ExplorerProfileEntity,
  ClassroomJoinCodeEntity,
];

@Module({
  imports: [
    ConfigModule,
    DiscoveryModule,
    TypeOrmModule.forFeature(ENTITIES),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const secret =
          config.get<string>('JWT_ACCESS_SECRET') ??
          'dev-access-secret-change-in-production-min-32-chars';
        assertSecretStrength('JWT_ACCESS_SECRET', secret);
        return { secret, signOptions: { expiresIn: '15m' } };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    OAuthService,
    AccessTokenGuard,
    PermissionsRESTGuard,
    AuthRouteAuditService,
    DomainEventEmitter,
  ],
  exports: [AuthService, OAuthService, AccessTokenGuard, PermissionsRESTGuard, JwtModule],
})
export class AuthModule {}
