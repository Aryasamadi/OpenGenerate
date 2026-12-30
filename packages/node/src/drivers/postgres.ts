import {
  type MigratableDriver,
  rewritePlaceholders,
  type SqlRunResult,
  type SqlValue,
} from '@channel-pilot/core';
import { Pool } from 'pg';

export class PostgresDriver implements MigratableDriver {
  readonly dialect = 'postgres' as const;
  private readonly pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString, max: 16 });
  }

  async all<T = Record<string, unknown>>(sql: string, params?: readonly SqlValue[]): Promise<T[]> {
    const { sql: text } = rewritePlaceholders(sql, 'dollar');
    const res = await this.pool.query(text, params ? [...params] : undefined);
    return res.rows as T[];
  }

  async get<T = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlValue[],
  ): Promise<T | null> {
    const rows = await this.all<T>(sql, params);
    return rows[0] ?? null;
  }

  async run(sql: string, params?: readonly SqlValue[]): Promise<SqlRunResult> {
    const { sql: text } = rewritePlaceholders(sql, 'dollar');
    const res = await this.pool.query(text, params ? [...params] : undefined);
    return {
      rowsAffected: res.rowCount ?? res.rows.length,
      rows: res.rows as Record<string, unknown>[],
    };
  }

  async execBatch(statements: string[]): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      for (const s of statements) await client.query(s);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
