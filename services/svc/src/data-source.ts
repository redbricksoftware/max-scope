import 'dotenv/config';
import { DataSource } from 'typeorm';
import { ENTITIES } from './entities/index.js';
import { MIGRATIONS } from './migrations/index.js';

const url = process.env.DATABASE_URL ?? 'postgres://maxscope:maxscope_dev@localhost:5433/max_scope_svc';

export const AppDataSource = new DataSource({
  type: 'postgres',
  url,
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : false,
  entities: [...ENTITIES],
  migrations: MIGRATIONS,
  migrationsTransactionMode: 'each',
  synchronize: false,
  extra: {
    options: '-c lock_timeout=5s -c tcp_keepalives_idle=30 -c tcp_keepalives_interval=10 -c tcp_keepalives_count=3',
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  },
  logging: false,
});
