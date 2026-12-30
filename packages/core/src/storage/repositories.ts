import type { Clock, KvStore, SqlDriver, SqlValue } from '../ports.js';

export type UserRole = 'user' | 'channel_admin' | 'super_admin';

export type UserListFilter = 'all' | 'user' | 'channel_admin' | 'super_admin' | 'banned';

export interface PageResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export function normalizePage(
  page: number,
  total: number,
  pageSize: number,
): {
  page: number;
  totalPages: number;
  offset: number;
} {
  const safeSize = Math.max(1, Math.floor(pageSize));
  const totalPages = Math.max(1, Math.ceil(total / safeSize));
  const clamped = Math.min(totalPages, Math.max(1, Math.floor(page || 1)));
  return { page: clamped, totalPages, offset: (clamped - 1) * safeSize };
}

function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (m) => `\\${m}`);
}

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
  referralCode: string | null;
  referredBy: number | null;
  panelInitialized: boolean;
  freePlanClaimed: boolean;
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
  referral_code?: string | null;
  referred_by?: number | null;
  panel_initialized?: number;
  free_plan_claimed?: number;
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
    referralCode: r.referral_code ?? null,
    referredBy:
      r.referred_by === null || r.referred_by === undefined ? null : Number(r.referred_by),
    panelInitialized: Number(r.panel_initialized ?? 0) !== 0,
    freePlanClaimed: Number(r.free_plan_claimed ?? 0) !== 0,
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

export interface UserStats {
  total: number;
  banned: number;
  admins: number;
  channelAdmins: number;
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

  async markPanelInitialized(userId: number): Promise<boolean> {
    const res = await this.db.run(
      'UPDATE users SET panel_initialized = 1, updated_at = ? WHERE id = ? AND panel_initialized = 0',
      [this.clock.now(), userId],
    );
    return res.rowsAffected === 1;
  }

  /** Atomic CAS: guarantees a user can claim a time-limited free trial at most once. */
  async claimFreePlanOnce(userId: number): Promise<boolean> {
    const res = await this.db.run(
      'UPDATE users SET free_plan_claimed = 1, updated_at = ? WHERE id = ? AND free_plan_claimed = 0',
      [this.clock.now(), userId],
    );
    return res.rowsAffected === 1;
  }

  /** Rollback helper if subscription creation fails right after claimFreePlanOnce. */
  async releaseFreePlanClaim(userId: number): Promise<void> {
    await this.db.run(
      'UPDATE users SET free_plan_claimed = 0, updated_at = ? WHERE id = ? AND free_plan_claimed = 1',
      [this.clock.now(), userId],
    );
  }

  async getByReferralCode(code: string): Promise<User | null> {
    const row = await this.db.get<UserRow>('SELECT * FROM users WHERE referral_code = ?', [
      code.trim().toUpperCase(),
    ]);
    return row ? toUser(row) : null;
  }

  /** Assign a referral code if the user does not yet have one (idempotent). */
  async ensureReferralCode(userId: number, candidateGenerator: () => string): Promise<string> {
    const existing = await this.getById(userId);
    if (existing?.referralCode) return existing.referralCode;
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = candidateGenerator().toUpperCase();
      try {
        const res = await this.db.run(
          `UPDATE users SET referral_code = ?, updated_at = ?
            WHERE id = ? AND referral_code IS NULL
            RETURNING referral_code`,
          [code, this.clock.now(), userId],
        );
        const saved = res.rows[0]?.referral_code;
        if (typeof saved === 'string') return saved;
        const fresh = await this.getById(userId);
        if (fresh?.referralCode) return fresh.referralCode;
      } catch {
        // Rare random collision on unique index — retry with a fresh code.
      }
    }
    throw new Error(`Could not allocate unique referral code for user ${userId}`);
  }

  /** Attribute referrer once (immutable once set). Returns true if attribution succeeded. */
  async setReferredByOnce(userId: number, referrerId: number): Promise<boolean> {
    const res = await this.db.run(
      'UPDATE users SET referred_by = ?, updated_at = ? WHERE id = ? AND referred_by IS NULL',
      [referrerId, this.clock.now(), userId],
    );
    return res.rowsAffected === 1;
  }

  async countReferredBy(referrerId: number): Promise<number> {
    const row = await this.db.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM users WHERE referred_by = ?',
      [referrerId],
    );
    return Number(row?.n ?? 0);
  }

  async countActiveSuperAdmins(): Promise<number> {
    const row = await this.db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM users WHERE role = 'super_admin' AND is_banned = 0",
    );
    return Number(row?.n ?? 0);
  }

  async list(filter: UserListFilter = 'all', page = 1, pageSize = 6): Promise<PageResult<User>> {
    const { where, params } = userFilterWhere(filter);
    const countRow = await this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM users${where}`,
      params,
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<UserRow>(
      `SELECT * FROM users${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, norm.offset],
    );
    return {
      items: rows.map(toUser),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  /** Search users by exact numeric Telegram ID or case-insensitive @username / name match. */
  async search(rawQuery: string, limit = 10): Promise<User[]> {
    const clean = rawQuery.trim();
    if (!clean) return [];
    const safeLimit = Math.min(25, Math.max(1, limit));

    if (/^\d+$/.test(clean)) {
      const id = Number(clean);
      if (Number.isSafeInteger(id)) {
        const exact = await this.getById(id);
        return exact ? [exact] : [];
      }
    }

    const stripped = clean.startsWith('@') ? clean.slice(1) : clean;
    const pattern = `%${escapeLike(stripped.toLowerCase())}%`;
    const rows = await this.db.all<UserRow>(
      `SELECT * FROM users
        WHERE LOWER(COALESCE(username, '')) LIKE ? ESCAPE '\\'
           OR LOWER(first_name) LIKE ? ESCAPE '\\'
           OR LOWER(COALESCE(last_name, '')) LIKE ? ESCAPE '\\'
        ORDER BY last_seen_at DESC, id DESC
        LIMIT ?`,
      [pattern, pattern, pattern, safeLimit],
    );
    return rows.map(toUser);
  }

  async count(): Promise<UserStats> {
    const row = await this.db.get<{
      total: number;
      banned: number;
      admins: number;
      channel_admins: number;
    }>(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN is_banned = 1 THEN 1 ELSE 0 END), 0) AS banned,
              COALESCE(SUM(CASE WHEN role = 'super_admin' THEN 1 ELSE 0 END), 0) AS admins,
              COALESCE(SUM(CASE WHEN role = 'channel_admin' THEN 1 ELSE 0 END), 0) AS channel_admins
         FROM users`,
    );
    return {
      total: Number(row?.total ?? 0),
      banned: Number(row?.banned ?? 0),
      admins: Number(row?.admins ?? 0),
      channelAdmins: Number(row?.channel_admins ?? 0),
    };
  }
}

function userFilterWhere(filter: UserListFilter): { where: string; params: SqlValue[] } {
  switch (filter) {
    case 'banned':
      return { where: ' WHERE is_banned = 1', params: [] };
    case 'user':
    case 'channel_admin':
    case 'super_admin':
      return { where: ' WHERE role = ?', params: [filter] };
    default:
      return { where: '', params: [] };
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

interface AuditRow {
  id: number;
  actor_id: number | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  details: string | null;
  created_at: number;
}

function toAuditEntry(r: AuditRow): AuditEntry {
  return {
    id: Number(r.id),
    actorId: r.actor_id === null ? null : Number(r.actor_id),
    action: r.action,
    targetType: r.target_type,
    targetId: r.target_id,
    details: r.details ? (JSON.parse(r.details) as Record<string, unknown>) : null,
    createdAt: Number(r.created_at),
  };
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
    const rows = await this.db.all<AuditRow>('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?', [
      limit,
    ]);
    return rows.map(toAuditEntry);
  }

  async listPage(
    page = 1,
    pageSize = 10,
    filter?: { actorId?: number; actionPrefix?: string },
  ): Promise<PageResult<AuditEntry>> {
    const clauses: string[] = [];
    const params: SqlValue[] = [];
    if (filter?.actorId !== undefined) {
      clauses.push('actor_id = ?');
      params.push(filter.actorId);
    }
    if (filter?.actionPrefix) {
      clauses.push("action LIKE ? ESCAPE '\\'");
      params.push(`${escapeLike(filter.actionPrefix)}%`);
    }
    const where = clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '';
    const countRow = await this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM audit_log${where}`,
      params,
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<AuditRow>(
      `SELECT * FROM audit_log${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, norm.offset],
    );
    return {
      items: rows.map(toAuditEntry),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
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

  async pruneExpired(limit = 1000): Promise<number> {
    const res = await this.db.run(
      `DELETE FROM kv WHERE key IN (
         SELECT key FROM kv WHERE expires_at IS NOT NULL AND expires_at <= ? LIMIT ?)`,
      [this.clock.now(), limit],
    );
    return res.rowsAffected;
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
