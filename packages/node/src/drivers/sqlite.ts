import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { MigratableDriver, SqlRunResult, SqlValue } from '@channel-pilot/core';

const HAS_RETURNING = /\bRETURNING\b/i;

function bindParams(params?: readonly SqlValue[]): SQLInputValue[] {
  if (!params) return [];
  return params.map((v) => (v === undefined ? null : v)) as SQLInputValue[];
}

/**
 * SQLite driver built on Node 22's built-in `node:sqlite` (zero native C++ addons).
 * Uses WAL mode and busy_timeout for safe concurrent access.
 */
export class SqliteDriver implements MigratableDriver {
  readonly dialect = 'sqlite' as const;
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true });
    }
    this.db = new DatabaseSync(path);
    this.db.exec(
      'PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;',
    );
  }

  async all<T = Record<string, unknown>>(sql: string, params?: readonly SqlValue[]): Promise<T[]> {
    const stmt = this.db.prepare(sql);
    return stmt.all(...bindParams(params)).map((r) => ({ ...r })) as T[];
  }

  async get<T = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlValue[],
  ): Promise<T | null> {
    const stmt = this.db.prepare(sql);
    const row = stmt.get(...bindParams(params));
    return row ? ({ ...row } as T) : null;
  }

  async run(sql: string, params?: readonly SqlValue[]): Promise<SqlRunResult> {
    const stmt = this.db.prepare(sql);
    const bound = bindParams(params);
    if (HAS_RETURNING.test(sql)) {
      const rows = stmt.all(...bound).map((r) => ({ ...r })) as Record<string, unknown>[];
      return { rowsAffected: rows.length, rows };
    }
    const info = stmt.run(...bound);
    return { rowsAffected: Number(info.changes), rows: [] };
  }

  async execBatch(statements: string[]): Promise<void> {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const s of statements) this.db.exec(s);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** Online, consistent backup using SQLite's VACUUM INTO. */
  async backupTo(destinationPath: string): Promise<void> {
    mkdirSync(dirname(destinationPath), { recursive: true });
    const escaped = destinationPath.replace(/'/g, "''");
    this.db.exec(`VACUUM INTO '${escaped}'`);
  }

  async ping(): Promise<void> {
    this.db.prepare('SELECT 1').get();
  }

  async close(): Promise<void> {
    this.db.close();
  }
}
