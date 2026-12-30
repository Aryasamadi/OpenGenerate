import {
  type ColumnDef,
  col,
  type IndexDef,
  index,
  type TableDef,
  table,
  uniqueIndex,
} from './schema-dsl.js';

/**
 * Structural migration steps. Only foldable operations are allowed so that the
 * current schema can always be derived from the migration history.
 */
export type MigrationStep =
  | { op: 'createTable'; table: TableDef }
  | { op: 'addColumn'; table: string; column: ColumnDef }
  | { op: 'createIndex'; table: string; index: IndexDef };

export interface Migration {
  /** Monotonic, never reused, never edited after release: `0001_initial`. */
  id: string;
  steps: MigrationStep[];
}

const createTable = (t: TableDef): MigrationStep => ({ op: 'createTable', table: t });

/**
 * RULE: released migrations are immutable. Define tables INLINE here (never import
 * a "current" definition), otherwise history silently changes.
 */
export const migrations: Migration[] = [
  {
    id: '0001_initial',
    steps: [
      createTable(
        table(
          'users',
          [
            col.integer('id').primaryKey(), // Telegram user id
            col.text('username'),
            col.text('first_name').notNull().default(''),
            col.text('last_name'),
            col.text('language_code'), // as reported by Telegram
            col.text('locale'), // chosen interface language; NULL until onboarding
            col.text('role').notNull().default('user'), // user | super_admin
            col.integer('is_banned').notNull().default(0),
            col.text('ban_reason'),
            col.integer('panel_chat_id'),
            col.integer('panel_message_id'),
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
            col.integer('last_seen_at').notNull(),
          ],
          [index('idx_users_role', ['role']), index('idx_users_created', ['created_at'])],
        ),
      ),
      createTable(
        table(
          'audit_log',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('actor_id'), // NULL = system
            col.text('action').notNull(),
            col.text('target_type'),
            col.text('target_id'),
            col.text('details'), // JSON
            col.integer('created_at').notNull(),
          ],
          [
            index('idx_audit_actor', ['actor_id', 'created_at']),
            index('idx_audit_target', ['target_type', 'target_id']),
            index('idx_audit_created', ['created_at']),
          ],
        ),
      ),
      createTable(
        table(
          'jobs',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.text('kind').notNull(),
            col.text('payload').notNull().default('{}'), // JSON
            col.text('status').notNull().default('queued'), // queued | running | done | dead
            col.integer('priority').notNull().default(100), // lower runs first
            col.integer('run_at').notNull(),
            col.integer('attempts').notNull().default(0),
            col.integer('max_attempts').notNull().default(5),
            col.integer('lease_until'),
            col.text('lease_token'),
            col.text('last_error'),
            col.text('idempotency_key'),
            col.text('concurrency_key'), // e.g. "channel:42" — limits parallelism per tenant
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
            col.integer('finished_at'),
          ],
          [
            index('idx_jobs_due', ['status', 'run_at', 'priority']),
            index('idx_jobs_lease', ['status', 'lease_until']),
            uniqueIndex('uq_jobs_idempotency', ['idempotency_key']),
            index('idx_jobs_concurrency', ['concurrency_key', 'status']),
          ],
        ),
      ),
      createTable(
        table(
          'kv',
          [
            col.text('key').primaryKey(),
            col.text('value').notNull(), // JSON
            col.integer('expires_at'),
          ],
          [index('idx_kv_expires', ['expires_at'])],
        ),
      ),
      createTable(
        table(
          'processed_updates',
          [col.integer('update_id').primaryKey(), col.integer('created_at').notNull()],
          [index('idx_processed_updates_created', ['created_at'])],
        ),
      ),
      createTable(
        table('settings', [
          col.text('key').primaryKey(),
          col.text('value').notNull(), // JSON
          col.integer('updated_at').notNull(),
          col.integer('updated_by'),
        ]),
      ),
    ],
  },
  {
    id: '0002_phase1_identity_support_i18n',
    steps: [
      { op: 'createIndex', table: 'users', index: index('idx_users_username', ['username']) },
      {
        op: 'createIndex',
        table: 'users',
        index: index('idx_users_banned', ['is_banned', 'updated_at']),
      },
      createTable(
        table(
          'ui_text_overrides',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.text('locale').notNull(), // en | fa
            col.text('text_key').notNull(),
            col.text('value').notNull(),
            col.integer('updated_at').notNull(),
            col.integer('updated_by'),
          ],
          [
            uniqueIndex('uq_ui_text_locale_key', ['locale', 'text_key']),
            index('idx_ui_text_locale', ['locale']),
          ],
        ),
      ),
      createTable(
        table(
          'support_tickets',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('user_id').notNull(),
            col.text('subject').notNull(),
            col.text('status').notNull().default('open'), // open | answered | closed
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
            col.integer('closed_at'),
            col.integer('closed_by'),
          ],
          [
            index('idx_tickets_user', ['user_id', 'updated_at']),
            index('idx_tickets_status', ['status', 'updated_at']),
          ],
        ),
      ),
      createTable(
        table(
          'support_messages',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('ticket_id').notNull(),
            col.integer('sender_id').notNull(),
            col.text('sender_role').notNull(), // user | admin
            col.text('body').notNull(),
            col.integer('created_at').notNull(),
          ],
          [index('idx_ticket_msgs_ticket', ['ticket_id', 'id'])],
        ),
      ),
      createTable(
        table(
          'mandatory_channels',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.text('chat_id').notNull(), // numeric -100... or @username
            col.text('title').notNull(),
            col.text('invite_url').notNull(),
            col.text('locale_scope').notNull().default('all'), // all | en | fa
            col.integer('is_active').notNull().default(1),
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
            col.integer('created_by'),
          ],
          [
            uniqueIndex('uq_mandatory_chat_locale', ['chat_id', 'locale_scope']),
            index('idx_mandatory_active', ['is_active', 'locale_scope']),
          ],
        ),
      ),
    ],
  },
];

/** Fold migrations into the current schema. Throws on inconsistent history. */
export function foldSchema(list: readonly Migration[] = migrations): TableDef[] {
  const tables = new Map<string, TableDef>();
  const seen = new Set<string>();
  for (const m of list) {
    if (seen.has(m.id)) throw new Error(`Duplicate migration id ${m.id}`);
    seen.add(m.id);
    for (const step of m.steps) {
      switch (step.op) {
        case 'createTable': {
          if (tables.has(step.table.name))
            throw new Error(`${m.id}: table ${step.table.name} exists`);
          tables.set(step.table.name, structuredCopy(step.table));
          break;
        }
        case 'addColumn': {
          const t = mustGet(tables, step.table, m.id);
          if (t.columns.some((c) => c.name === step.column.name)) {
            throw new Error(`${m.id}: column ${step.table}.${step.column.name} exists`);
          }
          if (step.column.notNull && step.column.default === undefined) {
            throw new Error(`${m.id}: added NOT NULL column needs a default`);
          }
          t.columns.push({ ...step.column });
          break;
        }
        case 'createIndex': {
          const t = mustGet(tables, step.table, m.id);
          t.indexes.push({ ...step.index, columns: [...step.index.columns] });
          break;
        }
      }
    }
  }
  return [...tables.values()];
}

function mustGet(tables: Map<string, TableDef>, name: string, id: string): TableDef {
  const t = tables.get(name);
  if (!t) throw new Error(`${id}: unknown table ${name}`);
  return t;
}

function structuredCopy(t: TableDef): TableDef {
  return {
    name: t.name,
    columns: t.columns.map((c) => ({ ...c })),
    indexes: t.indexes.map((i) => ({ ...i, columns: [...i.columns] })),
  };
}
