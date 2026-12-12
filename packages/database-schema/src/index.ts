export * from './migrations/runner.ts';
export * from './seeds/pakistan-retail-seed.ts';
export * from './sqlite/schema-sql.ts';
export * from './postgres/schema-sql.ts';

import { SQLITE_SCHEMA_SQL } from './sqlite/schema-sql.ts';
import { POSTGRES_SCHEMA_SQL } from './postgres/schema-sql.ts';

export function getSqliteSchemaSql(): string {
  return SQLITE_SCHEMA_SQL;
}

export function getPostgresSchemaSql(): string {
  return POSTGRES_SCHEMA_SQL;
}

