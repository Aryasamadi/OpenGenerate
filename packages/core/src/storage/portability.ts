import type { SqlDialect, SqlDriver, SqlValue } from '../ports.js';
import { sha256Hex } from '../security/crypto.js';
import { type MigratableDriver, migrate } from './ddl.js';
import { foldSchema, migrations } from './migrations.js';
import type { ColumnType, TableDef } from './schema-dsl.js';

export const PORTABLE_SNAPSHOT_FORMAT = 'opengenerate.snapshot';
export const PORTABLE_SNAPSHOT_VERSION = 1;

/** Ephemeral/cache tables omitted from default portable snapshots unless explicitly requested. */
const EPHEMERAL_TABLES = new Set<string>(['processed_updates', 'kv_store']);

/** Encrypted credential & token hash columns nulled when exporting with `redactSecrets: true`. */
const SECRET_COLUMNS = new Set<string>([
  'api_key_enc',
  'extra_headers_enc',
  'credentials_enc',
  'token_hash',
]);

export interface PortableSnapshot {
  format: typeof PORTABLE_SNAPSHOT_FORMAT;
  schemaVersion: typeof PORTABLE_SNAPSHOT_VERSION;
  exportedAt: number;
  sourceDialect: SqlDialect;
  latestMigration: string;
  redactedSecrets: boolean;
  rowCounts: Record<string, number>;
  sha256: string;
  tables: Record<string, Record<string, unknown>[]>;
}

export interface ExportSnapshotOptions {
  /** Include ephemeral cache/dedupe tables (`processed_updates`, `kv_store`). Default false. */
  includeEphemeral?: boolean;
  /** Strip encrypted secret columns (`*_enc`, `token_hash`) for safe staging/debug exports. Default false. */
  redactSecrets?: boolean;
  /** Unix timestamp override (defaults to current UTC seconds). */
  now?: number;
}

export interface ImportSnapshotOptions {
  /**
   * - `replace`: clears target tables before importing (clean restore / full DB migration).
   * - `merge`: keeps existing rows and skips conflicting keys (`ON CONFLICT DO NOTHING`).
   */
  mode?: 'replace' | 'merge';
  /** Unix timestamp override for running migrations before import. */
  now?: number;
}

export interface ImportSnapshotResult {
  dialect: SqlDialect;
  mode: 'replace' | 'merge';
  tablesImported: number;
  rowsInserted: number;
  rowsSkipped: number;
  sequencesSynced: number;
}

function getExportableTables(includeEphemeral: boolean): TableDef[] {
  return foldSchema().filter((t) => includeEphemeral || !EPHEMERAL_TABLES.has(t.name));
}

function normalizeCellForExport(val: unknown): unknown {
  if (val === undefined || val === null) return null;
  if (typeof val === 'bigint') {
    const n = Number(val);
    return Number.isSafeInteger(n) ? n : val.toString();
  }
  return val;
}

function normalizeCellForImport(val: unknown, colType: ColumnType): SqlValue {
  if (val === undefined || val === null) return null;
  if (colType === 'integer' || colType === 'real') {
    if (typeof val === 'number') return val;
    if (typeof val === 'string' && /^-?\d+(?:\.\d+)?$/.test(val)) return Number(val);
    return Number(val);
  }
  if (colType === 'text') {
    return typeof val === 'string' ? val : JSON.stringify(val);
  }
  if (val instanceof Uint8Array) return val;
  return String(val);
}

/**
 * Export an integrity-checked (SHA-256), dialect-neutral JSON snapshot of all OpenGenerate tables.
 * Portable across SQLite, PostgreSQL 16, and Telegram Serverless (`tgcloud`).
 */
export async function exportPortableSnapshot(
  db: SqlDriver,
  opts: ExportSnapshotOptions = {},
): Promise<PortableSnapshot> {
  const includeEphemeral = opts.includeEphemeral ?? false;
  const redactSecrets = opts.redactSecrets ?? false;
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const tableDefs = getExportableTables(includeEphemeral);

  const tables: Record<string, Record<string, unknown>[]> = {};
  const rowCounts: Record<string, number> = {};

  for (const t of tableDefs) {
    const pkCol = t.columns.find((c) => c.primaryKey)?.name ?? t.columns[0]!.name;
    const rawRows = await db.all<Record<string, unknown>>(
      `SELECT * FROM ${t.name} ORDER BY ${pkCol} ASC`,
    );
    const cleaned = rawRows.map((row) => {
      const out: Record<string, unknown> = {};
      for (const col of t.columns) {
        if (redactSecrets && SECRET_COLUMNS.has(col.name)) {
          out[col.name] = null;
        } else {
          out[col.name] = normalizeCellForExport(row[col.name]);
        }
      }
      return out;
    });
    tables[t.name] = cleaned;
    rowCounts[t.name] = cleaned.length;
  }

  const sha256 = await sha256Hex(JSON.stringify(tables));

  return {
    format: PORTABLE_SNAPSHOT_FORMAT,
    schemaVersion: PORTABLE_SNAPSHOT_VERSION,
    exportedAt: now,
    sourceDialect: db.dialect,
    latestMigration: migrations[migrations.length - 1]!.id,
    redactedSecrets: redactSecrets,
    rowCounts,
    sha256,
    tables,
  };
}

/**
 * Verify integrity checksum and import a portable snapshot into SQLite or PostgreSQL.
 * Strictly whitelists table and column names against `foldSchema()` and auto-syncs
 * PostgreSQL identity sequences after importing explicit IDs.
 */
export async function importPortableSnapshot(
  db: MigratableDriver,
  snapshot: PortableSnapshot,
  opts: ImportSnapshotOptions = {},
): Promise<ImportSnapshotResult> {
  if (!snapshot || typeof snapshot !== 'object') {
    throw new Error('Invalid snapshot: expected a JSON object.');
  }
  if (snapshot.format !== PORTABLE_SNAPSHOT_FORMAT) {
    throw new Error(`Unsupported snapshot format: "${String(snapshot.format)}".`);
  }
  if (snapshot.schemaVersion !== PORTABLE_SNAPSHOT_VERSION) {
    throw new Error(`Unsupported snapshot schemaVersion: ${String(snapshot.schemaVersion)}.`);
  }
  if (!snapshot.tables || typeof snapshot.tables !== 'object') {
    throw new Error('Invalid snapshot: missing tables map.');
  }

  const computedHash = await sha256Hex(JSON.stringify(snapshot.tables));
  if (computedHash !== snapshot.sha256) {
    throw new Error(
      'Snapshot integrity verification failed: SHA-256 checksum mismatch (file corrupted or modified).',
    );
  }

  const mode = opts.mode ?? 'merge';
  const now = opts.now ?? Math.floor(Date.now() / 1000);

  // Ensure target database has all migrations applied before importing rows.
  await migrate(db, now);

  const schemaTables = foldSchema();
  const tableMap = new Map<string, TableDef>(schemaTables.map((t) => [t.name, t]));

  // Validate every table name in the snapshot strictly against the canonical schema whitelist.
  const targetTables: TableDef[] = [];
  for (const name of Object.keys(snapshot.tables)) {
    const def = tableMap.get(name);
    if (!def) {
      throw new Error(`Snapshot contains unknown table "${name}" not present in current schema.`);
    }
    if (!Array.isArray(snapshot.tables[name])) {
      throw new Error(`Snapshot table "${name}" must be an array of row objects.`);
    }
    targetTables.push(def);
  }

  if (mode === 'replace') {
    for (let i = targetTables.length - 1; i >= 0; i--) {
      await db.run(`DELETE FROM ${targetTables[i]!.name}`);
    }
  }

  let rowsInserted = 0;
  let rowsSkipped = 0;
  let sequencesSynced = 0;

  for (const t of targetTables) {
    const rows = snapshot.tables[t.name]!;
    if (rows.length === 0) continue;

    const colNames = t.columns.map((c) => c.name);
    const placeholders = colNames.map(() => '?').join(', ');
    const conflictClause = mode === 'merge' ? ' ON CONFLICT DO NOTHING' : '';
    const insertSql = `INSERT INTO ${t.name} (${colNames.join(', ')}) VALUES (${placeholders})${conflictClause}`;

    for (const row of rows) {
      if (!row || typeof row !== 'object') {
        throw new Error(`Invalid row in snapshot table "${t.name}".`);
      }
      const params: SqlValue[] = t.columns.map((col) =>
        normalizeCellForImport((row as Record<string, unknown>)[col.name], col.type),
      );
      const res = await db.run(insertSql, params);
      if (res.rowsAffected > 0) {
        rowsInserted += res.rowsAffected;
      } else {
        rowsSkipped++;
      }
    }

    // On PostgreSQL, advance GENERATED BY DEFAULT AS IDENTITY sequence after explicit ID imports
    // so subsequent auto-increment INSERTs never collide with imported rows!
    if (db.dialect === 'postgres') {
      const autoCol = t.columns.find((c) => c.primaryKey && c.autoIncrement);
      if (autoCol) {
        await db.get(
          `SELECT setval(
             pg_get_serial_sequence('${t.name}', '${autoCol.name}'),
             COALESCE((SELECT MAX(${autoCol.name}) FROM ${t.name}), 1),
             true
           )`,
        );
        sequencesSynced++;
      }
    }
  }

  return {
    dialect: db.dialect,
    mode,
    tablesImported: targetTables.length,
    rowsInserted,
    rowsSkipped,
    sequencesSynced,
  };
}
