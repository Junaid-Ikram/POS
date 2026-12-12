import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { DatabaseSync } from 'node:sqlite';
import { MigrationRunner, type MigrationStep } from '../src/migrations/runner.ts';
import { seedPakistanRetailDatabase } from '../src/seeds/pakistan-retail-seed.ts';
import { getSqliteSchemaSql, getPostgresSchemaSql } from '../src/index.ts';

describe('Database Schema: SQLite Migrations & Pakistani Retail Seeds', () => {
  it('should read SQLite and Postgres DDL schema files', () => {
    const sqliteSql = getSqliteSchemaSql();
    const pgSql = getPostgresSchemaSql();

    assert.ok(sqliteSql.includes('CREATE TABLE IF NOT EXISTS products'));
    assert.ok(sqliteSql.includes('PRAGMA journal_mode = WAL'));
    assert.ok(pgSql.includes('CREATE TABLE IF NOT EXISTS cloud_products'));
  });

  it('should execute schema migrations idempotently from an empty database', () => {
    const db = new DatabaseSync(':memory:');
    const runner = new MigrationRunner(db as any);

    const migrations: MigrationStep[] = [
      {
        version: 1,
        name: 'initial_core_schema',
        upSql: getSqliteSchemaSql()
      }
    ];

    // First run
    const result1 = runner.runMigrations(migrations);
    assert.strictEqual(result1.appliedCount, 1);
    assert.strictEqual(result1.alreadyAppliedCount, 0);

    // Second run (idempotent no-op)
    const result2 = runner.runMigrations(migrations);
    assert.strictEqual(result2.appliedCount, 0);
    assert.strictEqual(result2.alreadyAppliedCount, 1);

    // Check tables created
    const tables = (db as any).prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
    const tableNames = tables.map((t: any) => t.name);

    assert.ok(tableNames.includes('products'));
    assert.ok(tableNames.includes('sales'));
    assert.ok(tableNames.includes('sale_items'));
    assert.ok(tableNames.includes('sale_payments'));
    assert.ok(tableNames.includes('cash_sessions'));
    assert.ok(tableNames.includes('customers'));
    assert.ok(tableNames.includes('sync_outbox'));
  });

  it('should detect checksum changes and reject altered applied migration scripts', () => {
    const db = new DatabaseSync(':memory:');
    const runner = new MigrationRunner(db as any);

    const step1: MigrationStep = {
      version: 1,
      name: 'initial_step',
      upSql: 'CREATE TABLE test_table (id TEXT PRIMARY KEY);'
    };

    runner.runMigrations([step1]);

    // Altered script with same version
    const alteredStep1: MigrationStep = {
      version: 1,
      name: 'initial_step',
      upSql: 'CREATE TABLE test_table (id TEXT PRIMARY KEY, name TEXT);'
    };

    assert.throws(
      () => runner.runMigrations([alteredStep1]),
      /checksum mismatch/
    );
  });

  it('should load Pakistani retail seed data and enforce foreign key integrity', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');

    const runner = new MigrationRunner(db as any);
    runner.runMigrations([
      {
        version: 1,
        name: 'initial_core_schema',
        upSql: getSqliteSchemaSql()
      }
    ]);

    // Run seed
    seedPakistanRetailDatabase(db as any);

    // Verify products seeded
    const products = (db as any).prepare('SELECT * FROM products').all();
    assert.ok(products.length >= 6);

    const milkpak = products.find((p: any) => p.sku === 'MILK-PAK-1L');
    assert.ok(milkpak);
    assert.strictEqual(milkpak.selling_price_cents, 28000);

    const panadol = products.find((p: any) => p.sku === 'PANADOL-500MG-BOX');
    assert.ok(panadol);
    assert.strictEqual(panadol.has_batches, 1);

    // Verify batches
    const batches = (db as any).prepare('SELECT * FROM product_batches WHERE product_id = ?').all('prod_panadol_500');
    assert.strictEqual(batches.length, 2);

    // Verify boutique variants
    const variants = (db as any).prepare('SELECT * FROM product_variants WHERE product_id = ?').all('prod_kurta_men');
    assert.strictEqual(variants.length, 3);

    // Verify customers
    const customer = (db as any).prepare('SELECT * FROM customers WHERE id = ?').get('cust_rasheed_01');
    assert.ok(customer);
    assert.strictEqual(customer.credit_limit_cents, 5000000);
  });
});
