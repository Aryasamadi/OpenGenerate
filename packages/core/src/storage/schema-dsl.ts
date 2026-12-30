/**
 * A tiny, dialect-neutral schema description.
 *
 * Migrations (storage/migrations.ts) are the single source of truth: the current
 * schema is obtained by folding them, and from it we generate
 *  - SQLite DDL and PostgreSQL DDL for self-hosted deployments, and
 *  - `tgcloud/schema.js` for Telegram Serverless (whose CLI diffs and migrates itself).
 *
 * Constraints chosen for portability (docs/adr/0003):
 *  - only INTEGER / TEXT / REAL / BLOB; booleans are 0/1 integers, JSON is TEXT,
 *    timestamps are unix seconds written by the application clock;
 *  - no foreign keys (tgcloud forbids them);
 *  - no composite primary keys (use a surrogate id + unique index);
 *  - defaults are literals only.
 */

export type ColumnType = 'integer' | 'text' | 'real' | 'blob';

export interface ColumnDef {
  name: string;
  type: ColumnType;
  primaryKey?: boolean;
  autoIncrement?: boolean;
  notNull?: boolean;
  unique?: boolean;
  default?: string | number;
}

export interface IndexDef {
  name: string;
  columns: string[];
  unique?: boolean;
  /** Partial index predicate in portable SQL, e.g. "status = 'queued'". */
  where?: string;
}

export interface TableDef {
  name: string;
  columns: ColumnDef[];
  indexes: IndexDef[];
}

const IDENT = /^[a-z][a-z0-9_]*$/;

export function assertIdent(name: string): string {
  if (!IDENT.test(name)) throw new Error(`Invalid SQL identifier: ${name}`);
  return name;
}

class ColumnBuilder {
  constructor(private readonly def: ColumnDef) {}
  primaryKey(opts: { autoIncrement?: boolean } = {}): this {
    this.def.primaryKey = true;
    this.def.notNull = true;
    if (opts.autoIncrement) this.def.autoIncrement = true;
    return this;
  }
  notNull(): this {
    this.def.notNull = true;
    return this;
  }
  unique(): this {
    this.def.unique = true;
    return this;
  }
  default(value: string | number): this {
    this.def.default = value;
    return this;
  }
  build(): ColumnDef {
    return { ...this.def };
  }
}

export const col = {
  integer: (name: string) => new ColumnBuilder({ name: assertIdent(name), type: 'integer' }),
  text: (name: string) => new ColumnBuilder({ name: assertIdent(name), type: 'text' }),
  real: (name: string) => new ColumnBuilder({ name: assertIdent(name), type: 'real' }),
  blob: (name: string) => new ColumnBuilder({ name: assertIdent(name), type: 'blob' }),
};

export function table(name: string, columns: ColumnBuilder[], indexes: IndexDef[] = []): TableDef {
  assertIdent(name);
  const cols = columns.map((c) => c.build());
  const pks = cols.filter((c) => c.primaryKey);
  if (pks.length !== 1) throw new Error(`Table ${name} must have exactly one primary key column`);
  for (const idx of indexes) {
    assertIdent(idx.name);
    for (const c of idx.columns) {
      if (!cols.some((x) => x.name === c))
        throw new Error(`Index ${idx.name}: unknown column ${c}`);
    }
  }
  return { name, columns: cols, indexes };
}

export function index(name: string, columns: string[], opts: { where?: string } = {}): IndexDef {
  return { name, columns, ...opts };
}

export function uniqueIndex(
  name: string,
  columns: string[],
  opts: { where?: string } = {},
): IndexDef {
  return { name, columns, unique: true, ...opts };
}
