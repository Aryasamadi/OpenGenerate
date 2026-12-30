import type { Clock, KvStore, SqlDriver } from '../ports.js';

export type UserRole = 'user' | 'super_admin';

export interface User {
  id: number;
  username: string | null;
  firstName: string;
  lastName: string | null;
  languageCode: string | null;
  locale: string | null;
  role: UserRole;
  isBanned: boolean;
  banReason: string | null;
  panelChatId: number | null;
  panelMessageId: number | null;
  createdAt: number;
  updatedAt: number;
  lastSeenAt: number;
}

interface UserRow {
  id: number;
  username: string | null;
  first_name: string;
  last_name: string | null;
  language_code: string | null;
  locale: string | null;
  role: UserRole;
  is_banned: number;
  ban_reason: string | null;
  panel_chat_id: number | null;
  panel_message_id: number | null;
  created_at: number;
  updated_at: number;
  last_seen_at: number;
}

function toUser(r: UserRow): User {
  return {
    id: Number(r.id),
    username: r.username,
    firstName: r.first_name,
    lastName: r.last_name,
    languageCode: r.language_code,
    locale: r.locale,
    role: r.role,
    isBanned: Number(r.is_banned) !== 0,
    banReason: r.ban_reason,
    panelChatId: r.panel_chat_id === null ? null : Number(r.panel_chat_id),
    panelMessageId: r.panel_message_id === null ? null : Number(r.panel_message_id),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    lastSeenAt: Number(r.last_seen_at),
  };
}

export interface UpsertUserInput {
  id: number;
  username?: string | null;
  firstName: string;
  lastName?: string | null;
  languageCode?: string | null;
  isBootstrapSuperAdmin?: boolean;
}

export class UserRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async getById(id: number): Promise<User | null> {
    const row = await this.db.get<UserRow>('SELECT * FROM users WHERE id = ?', [id]);
    return row ? toUser(row) : null;
  }

  /** Create or refresh profile metadata. Promotes bootstrap super-admins atomically. */
  async upsertFromTelegram(input: UpsertUserInput): Promise<User> {
    const now = this.clock.now();
    const role: UserRole = input.isBootstrapSuperAdmin ? 'super_admin' : 'user';
    const res = await this.db.run(
      `INSERT INTO users (id, username, first_name, last_name, language_code, role, created_at, updated_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         username = excluded.username,
         first_name = excluded.first_name,
         last_name = excluded.last_name,
         language_code = COALESCE(excluded.language_code, users.language_code),
         role = CASE WHEN excluded.role = 'super_admin' THEN 'super_admin' ELSE users.role END,
         updated_at = excluded.updated_at,
         last_seen_at = excluded.last_seen_at
       RETURNING *`,
      [
        input.id,
        input.username ?? null,
        input.firstName,
        input.lastName ?? null,
        input.languageCode ?? null,
        role,
        now,
        now,
        now,
      ],
    );
    return toUser(res.rows[0] as unknown as UserRow);
  }

  async setLocale(userId: number, locale: string): Promise<void> {
    await this.db.run('UPDATE users SET locale = ?, updated_at = ? WHERE id = ?', [
      locale,
      this.clock.now(),
      userId,
    ]);
  }

  async setPanelMessage(userId: number, chatId: number, messageId: number): Promise<void> {
    await this.db.run(
      'UPDATE users SET panel_chat_id = ?, panel_message_id = ?, updated_at = ? WHERE id = ?',
      [chatId, messageId, this.clock.now(), userId],
    );
  }

  async setBanned(userId: number, banned: boolean, reason: string | null = null): Promise<void> {
    await this.db.run(
      'UPDATE users SET is_banned = ?, ban_reason = ?, updated_at = ? WHERE id = ?',
      [banned ? 1 : 0, banned ? reason : null, this.clock.now(), userId],
    );
  }

  async setRole(userId: number, role: UserRole): Promise<void> {
    await this.db.run('UPDATE users SET role = ?, updated_at = ? WHERE id = ?', [
      role,
      this.clock.now(),
      userId,
    ]);
  }

  async count(): Promise<{ total: number; banned: number; admins: number }> {
    const row = await this.db.get<{ total: number; banned: number; admins: number }>(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN is_banned = 1 THEN 1 ELSE 0 END), 0) AS banned,
              COALESCE(SUM(CASE WHEN role = 'super_admin' THEN 1 ELSE 0 END), 0) AS admins
         FROM users`,
    );
    return {
      total: Number(row?.total ?? 0),
      banned: Number(row?.banned ?? 0),
      admins: Number(row?.admins ?? 0),
    };
  }
}

export interface AuditEntryInput {
  actorId: number | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  details?: Record<string, unknown> | null;
}

export interface AuditEntry extends AuditEntryInput {
  id: number;
  createdAt: number;
}

export class AuditRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async record(entry: AuditEntryInput): Promise<void> {
    await this.db.run(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        entry.actorId,
        entry.action,
        entry.targetType ?? null,
        entry.targetId ?? null,
        entry.details ? JSON.stringify(entry.details) : null,
        this.clock.now(),
      ],
    );
  }

  async recent(limit = 20): Promise<AuditEntry[]> {
    const rows = await this.db.all<{
      id: number;
      actor_id: number | null;
      action: string;
      target_type: string | null;
      target_id: string | null;
      details: string | null;
      created_at: number;
    }>('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?', [limit]);
    return rows.map((r) => ({
      id: Number(r.id),
      actorId: r.actor_id === null ? null : Number(r.actor_id),
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      details: r.details ? (JSON.parse(r.details) as Record<string, unknown>) : null,
      createdAt: Number(r.created_at),
    }));
  }
}

/** Deduplicates Telegram updates across webhook retries or restarts. */
export class UpdateDedupeRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  /** Returns true if this update_id has not been seen before and is now claimed. */
  async claim(updateId: number): Promise<boolean> {
    const res = await this.db.run(
      `INSERT INTO processed_updates (update_id, created_at) VALUES (?, ?)
       ON CONFLICT (update_id) DO NOTHING`,
      [updateId, this.clock.now()],
    );
    return res.rowsAffected === 1;
  }

  async pruneOlderThan(seconds: number, limit = 1000): Promise<number> {
    const cutoff = this.clock.now() - seconds;
    const res = await this.db.run(
      `DELETE FROM processed_updates WHERE update_id IN (
         SELECT update_id FROM processed_updates WHERE created_at < ? ORDER BY update_id LIMIT ?)`,
      [cutoff, limit],
    );
    return res.rowsAffected;
  }
}

/** SQL-backed KvStore used by self-hosted runtimes (tgcloud uses native `sdk.kv`). */
export class SqlKvStore implements KvStore {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async get<T = unknown>(key: string): Promise<T | null> {
    const row = await this.db.get<{ value: string; expires_at: number | null }>(
      'SELECT value, expires_at FROM kv WHERE key = ?',
      [key],
    );
    if (!row) return null;
    if (row.expires_at !== null && Number(row.expires_at) <= this.clock.now()) {
      await this.delete(key);
      return null;
    }
    return JSON.parse(row.value) as T;
  }

  async set(key: string, value: unknown, ttlSeconds?: number): Promise<void> {
    const expiresAt =
      ttlSeconds === undefined ? null : this.clock.now() + Math.max(1, Math.floor(ttlSeconds));
    await this.db.run(
      `INSERT INTO kv (key, value, expires_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`,
      [key, JSON.stringify(value), expiresAt],
    );
  }

  async delete(key: string): Promise<void> {
    await this.db.run('DELETE FROM kv WHERE key = ?', [key]);
  }
}

export class SettingsRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async get<T = unknown>(key: string): Promise<T | null> {
    const row = await this.db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [
      key,
    ]);
    return row ? (JSON.parse(row.value) as T) : null;
  }

  async set(key: string, value: unknown, updatedBy: number | null = null): Promise<void> {
    await this.db.run(
      `INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      [key, JSON.stringify(value), this.clock.now(), updatedBy],
    );
  }
}
