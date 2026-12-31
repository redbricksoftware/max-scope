import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { Public } from '../auth/decorators/auth.decorators.js';

@Controller()
export class HealthController {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  @Public()
  @Get('healthz')
  healthz() {
    return { ok: true, service: 'max-scope-svc', timestamp: new Date().toISOString() };
  }

  @Public()
  @Get('readyz')
  async readyz() {
    try {
      await this.dataSource.query('SELECT 1');
      return { ok: true, db: 'up', timestamp: new Date().toISOString() };
    } catch {
      throw new ServiceUnavailableException({ ok: false, db: 'down' });
    }
  }
}
