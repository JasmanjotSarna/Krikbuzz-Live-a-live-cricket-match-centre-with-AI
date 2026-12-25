import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { logger } from './logger.js';

const { Pool } = pg;

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbClient {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
}

export interface Database extends DbClient {
  withTransaction<T>(fn: (client: DbClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  isPglite: boolean;
}

export async function createDatabase(databaseUrl?: string): Promise<Database> {
  if (databaseUrl) {
    const pool = new Pool({
      connectionString: databaseUrl,
      max: 20,
      idleTimeoutMillis: 30000,
    });

    // Test connection
    await pool.query('SELECT 1');
    logger.info('Connected to PostgreSQL via pg.Pool');

    return {
      isPglite: false,
      async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
        const res = await pool.query(sql, params);
        return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
      },
      async withTransaction<T>(fn: (client: DbClient) => Promise<T>): Promise<T> {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const wrapped: DbClient = {
            async query<R = Record<string, unknown>>(sql: string, params: unknown[] = []) {
              const res = await client.query(sql, params);
              return { rows: res.rows as R[], rowCount: res.rowCount ?? res.rows.length };
            },
          };
          const result = await fn(wrapped);
          await client.query('COMMIT');
          return result;
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      },
      async close() {
        await pool.end();
      },
    };
  }

  // Fallback to embedded PGlite for zero-dependency local dev & tests
  const { PGlite } = await import('@electric-sql/pglite');
  const pglite = new PGlite();
  await pglite.waitReady;
  logger.info('Connected to embedded PGlite (PostgreSQL WASM)');

  // Serialize transactions in PGlite since it's a single-connection embedded engine
  let txQueue: Promise<void> = Promise.resolve();

  return {
    isPglite: true,
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
      const res = await pglite.query(sql, params);
      return { rows: res.rows as T[], rowCount: res.affectedRows ?? res.rows.length };
    },
    async withTransaction<T>(fn: (client: DbClient) => Promise<T>): Promise<T> {
      let release!: () => void;
      const prev = txQueue;
      txQueue = new Promise<void>((resolve) => {
        release = resolve;
      });
      await prev;
      try {
        return await pglite.transaction(async (tx) => {
          const wrapped: DbClient = {
            async query<R = Record<string, unknown>>(sql: string, params: unknown[] = []) {
              const res = await tx.query(sql, params);
              return { rows: res.rows as R[], rowCount: res.affectedRows ?? res.rows.length };
            },
          };
          return await fn(wrapped);
        });
      } finally {
        release();
      }
    },
    async close() {
      await pglite.close();
    },
  };
}

export async function runMigrations(db: Database): Promise<void> {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const migrationsDir = path.resolve(__dirname, '../migrations');
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Migrations directory not found: ${migrationsDir}`);
  }

  await db.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const existing = await db.query<{ filename: string }>(
      'SELECT filename FROM schema_migrations WHERE filename = $1',
      [file]
    );
    if (existing.rows.length > 0) {
      continue;
    }
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8');
    // PGlite/pg: execute statements; for PGlite use exec-style or split if needed,
    // actually both pg and pglite support multi-statement query when no params are passed,
    // except pg.Pool.query supports multi-statement strings, whereas pglite.query only supports single statement!
    // So let's split by semicolon safely or run statement by statement.
    const statements = sql
      .split(/;\s*(?:\r?\n|$)/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    await db.withTransaction(async (tx) => {
      for (const stmt of statements) {
        await tx.query(stmt);
      }
      await tx.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
    });
    logger.info('Applied migration', { file });
  }
}
