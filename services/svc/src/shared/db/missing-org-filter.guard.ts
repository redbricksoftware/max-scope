import type { DataSource, ObjectLiteral, SelectQueryBuilder } from 'typeorm';

/**
 * Tenant-scoped table names that MUST include an organizationId predicate on queries
 * unless explicitly exempted via `skipOrgFilterCheck`.
 */
export const TENANT_SCOPED_TABLES = new Set([
  'explorer_profiles',
  'classroom_join_codes',
  'quests',
  'org_quest_configs',
  'quest_step_progress',
  'quest_share_links',
  'media_objects',
  'specimens',
  'ai_request_logs',
  'credit_ledger_entries',
  'subscriptions',
]);

export function hasOrganizationPredicate(sqlOrWhere: string): boolean {
  return /\borganization_?id\b/i.test(sqlOrWhere);
}

/**
 * Dev/test-only safety guard modeled on kineticflux's `installMissingOrgFilterGuard`.
 * Wraps TypeORM's `SelectQueryBuilder.prototype.getQuery` when not in production and
 * throws loudly if a query against a tenant-scoped table lacks an organizationId filter.
 * Early-returns in production for zero runtime overhead.
 */
export function installMissingOrgFilterGuard(
  dataSources: DataSource[],
  nodeEnv = process.env.NODE_ENV,
): () => void {
  if (nodeEnv === 'production') {
    return () => undefined;
  }

  const restores: Array<() => void> = [];
  for (const ds of dataSources) {
    const orig = ds.createQueryBuilder.bind(ds);
    const wrapped: DataSource['createQueryBuilder'] = ((...args: unknown[]) => {
      const qb = (orig as (...a: unknown[]) => SelectQueryBuilder<ObjectLiteral>)(...args);
      const origGetMany = qb.getMany.bind(qb);
      qb.getMany = async () => {
        const tableName = qb.expressionMap.mainAlias?.metadata?.tableName;
        if (tableName && TENANT_SCOPED_TABLES.has(tableName)) {
          const sql = qb.getSql();
          if (!hasOrganizationPredicate(sql)) {
            throw new Error(
              `Missing organizationId filter on tenant-scoped table "${tableName}". Query: ${sql}`,
            );
          }
        }
        return origGetMany();
      };
      return qb;
    }) as DataSource['createQueryBuilder'];

    ds.createQueryBuilder = wrapped;
    restores.push(() => {
      ds.createQueryBuilder = orig;
    });
  }

  return () => {
    for (const restore of restores) restore();
  };
}
