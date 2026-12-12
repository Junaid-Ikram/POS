import * as crypto from 'node:crypto';

export interface MigrationStep {
  version: number;
  name: string;
  upSql: string;
  downSql?: string;
}

export interface AppliedMigrationRecord {
  version: number;
  name: string;
  checksum: string;
  applied_at: string;
}

export interface SqliteDatabaseExecutor {
  exec(sql: string): void;
  prepare(sql: string): {
    all(...params: any[]): any[];
    get(...params: any[]): any;
    run(...params: any[]): { changes: number; lastInsertRowid: number | bigint };
  };
}

export class MigrationRunner {
  private db: SqliteDatabaseExecutor;

  constructor(db: SqliteDatabaseExecutor) {
    this.db = db;
    this.ensureMigrationTable();
  }

  private ensureMigrationTable(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        checksum TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);
  }

  public static calculateChecksum(sql: string): string {
    return crypto.createHash('sha256').update(sql.trim()).digest('hex');
  }

  public getAppliedMigrations(): AppliedMigrationRecord[] {
    return this.db.prepare('SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version ASC').all() as AppliedMigrationRecord[];
  }

  public runMigrations(migrations: MigrationStep[]): { appliedCount: number; alreadyAppliedCount: number } {
    const applied = this.getAppliedMigrations();
    const appliedMap = new Map(applied.map((m) => [m.version, m]));

    let appliedCount = 0;
    let alreadyAppliedCount = 0;

    // Sort migrations by version ascending
    const sorted = [...migrations].sort((a, b) => a.version - b.version);

    for (const migration of sorted) {
      const currentChecksum = MigrationRunner.calculateChecksum(migration.upSql);
      const existing = appliedMap.get(migration.version);

      if (existing) {
        if (existing.checksum !== currentChecksum) {
          throw new Error(
            `Migration checksum mismatch for version ${migration.version} (${migration.name}). The migration script was modified after being applied!`
          );
        }
        alreadyAppliedCount++;
        continue;
      }

      // Execute migration inside a single atomic step
      this.db.exec(migration.upSql);

      this.db.prepare(`
        INSERT INTO schema_migrations (version, name, checksum, applied_at)
        VALUES (?, ?, ?, ?)
      `).run(
        migration.version,
        migration.name,
        currentChecksum,
        new Date().toISOString()
      );

      appliedCount++;
    }

    return { appliedCount, alreadyAppliedCount };
  }
}
