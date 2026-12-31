import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { getDataSourceToken } from '@nestjs/typeorm';
import cookieParser from 'cookie-parser';
import express, { type Request } from 'express';
import helmet from 'helmet';
import type { DataSource } from 'typeorm';
import { AppModule } from './app.module.js';
import {
  assertProductionSecrets,
  assertRecognizedNodeEnv,
  isProductionLike,
  resolveCorsOrigins,
  resolveTrustProxy,
} from './shared/config/env-assertions.js';
import { installMissingOrgFilterGuard } from './shared/db/missing-org-filter.guard.js';
import { GlobalExceptionFilter } from './shared/filters/global-exception.filter.js';
import { AppLogger } from './shared/logger/app-logger.js';

assertRecognizedNodeEnv();
assertProductionSecrets();

const logger = new AppLogger('max-scope-svc');

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, {
    logger,
    bodyParser: false,
  });

  const expressApp = app.getHttpAdapter().getInstance() as express.Application;
  expressApp.set('trust proxy', resolveTrustProxy(process.env.TRUST_PROXY, isProductionLike()));

  // Preserve req.rawBody for Stripe webhook signature verification.
  expressApp.use(
    express.json({
      limit: '4mb',
      verify: (req: Request & { rawBody?: Buffer }, _res, buf) => {
        req.rawBody = buf;
      },
    }),
  );
  expressApp.use(express.urlencoded({ extended: true, limit: '2mb' }));
  expressApp.use(helmet());
  expressApp.use(cookieParser());

  app.enableCors({
    origin: resolveCorsOrigins(),
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'Stripe-Signature'],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: false,
      transform: true,
    }),
  );
  app.useGlobalFilters(new GlobalExceptionFilter());

  // Dev/test safety net: throw when tenant-scoped queries omit organizationId.
  const dataSource = app.get<DataSource>(getDataSourceToken());
  installMissingOrgFilterGuard([dataSource]);

  if (!isProductionLike() || process.env.SWAGGER_ENABLED === 'true') {
    const config = new DocumentBuilder()
      .setTitle('Max-Scope Hosted API')
      .setDescription('Cloud sync, quests, media, hosted AI, billing, and MCP API for Max-Scope.')
      .setVersion('0.1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document);
  }

  const port = Number.parseInt(process.env.PORT ?? '3000', 10);
  await app.listen(port);
  logger.log(`Max-Scope hosted service listening on :${port}`);
}

void bootstrap();
