import type { Clock, SqlDriver, SqlValue } from '../ports.js';
import { normalizePage, type PageResult } from './repositories.js';

export type BroadcastAudience =
  'all' | 'channel_admins' | 'locale_fa' | 'locale_en' | 'active_subs';
export type BroadcastStatus = 'draft' | 'queued' | 'running' | 'completed' | 'cancelled' | 'failed';

export interface Broadcast {
  id: number;
  createdBy: number;
  targetAudience: BroadcastAudience;
  bodyHtml: string;
  status: BroadcastStatus;
  totalRecipients: number;
  sentCount: number;
  blockedCount: number;
  failedCount: number;
  lastCursorUserId: number;
  lastError: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

interface BroadcastRow {
  id: number;
  created_by: number;
  target_audience: BroadcastAudience;
  body_html: string;
  status: BroadcastStatus;
  total_recipients: number;
  sent_count: number;
  blocked_count: number;
  failed_count: number;
  last_cursor_user_id: number;
  last_error: string | null;
  started_at: number | null;
  finished_at: number | null;
  created_at: number;
  updated_at: number;
}

function toBroadcast(r: BroadcastRow): Broadcast {
  return {
    id: Number(r.id),
    createdBy: Number(r.created_by),
    targetAudience: r.target_audience,
    bodyHtml: r.body_html,
    status: r.status,
    totalRecipients: Number(r.total_recipients),
    sentCount: Number(r.sent_count),
    blockedCount: Number(r.blocked_count),
    failedCount: Number(r.failed_count),
    lastCursorUserId: Number(r.last_cursor_user_id),
    lastError: r.last_error,
    startedAt: r.started_at === null ? null : Number(r.started_at),
    finishedAt: r.finished_at === null ? null : Number(r.finished_at),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

function audienceFilterSql(
  audience: BroadcastAudience,
  now: number,
): { join: string; where: string; params: SqlValue[] } {
  switch (audience) {
    case 'channel_admins':
      return {
        join: '',
        where: "u.is_banned = 0 AND u.role IN ('channel_admin', 'super_admin')",
        params: [],
      };
    case 'locale_fa':
      return {
        join: '',
        where: "u.is_banned = 0 AND u.locale = 'fa'",
        params: [],
      };
    case 'locale_en':
      return {
        join: '',
        where: "u.is_banned = 0 AND u.locale = 'en'",
        params: [],
      };
    case 'active_subs':
      return {
        join: '',
        where:
          "u.is_banned = 0 AND EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = u.id AND s.status = 'active' AND (s.expires_at IS NULL OR s.expires_at > ?))",
        params: [now],
      };
    default:
      return {
        join: '',
        where: 'u.is_banned = 0',
        params: [],
      };
  }
}

export class BroadcastRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async createDraft(input: {
    createdBy: number;
    targetAudience: BroadcastAudience;
    bodyHtml: string;
    totalRecipients: number;
  }): Promise<Broadcast> {
    const now = this.clock.now();
    const res = await this.db.run(
      `INSERT INTO broadcasts (
         created_by, target_audience, body_html, status, total_recipients,
         sent_count, blocked_count, failed_count, last_cursor_user_id, created_at, updated_at
       ) VALUES (?, ?, ?, 'draft', ?, 0, 0, 0, 0, ?, ?)
       RETURNING *`,
      [input.createdBy, input.targetAudience, input.bodyHtml, input.totalRecipients, now, now],
    );
    return toBroadcast(res.rows[0] as unknown as BroadcastRow);
  }

  async getById(id: number): Promise<Broadcast | null> {
    const row = await this.db.get<BroadcastRow>('SELECT * FROM broadcasts WHERE id = ?', [id]);
    return row ? toBroadcast(row) : null;
  }

  async list(page = 1, pageSize = 6): Promise<PageResult<Broadcast>> {
    const countRow = await this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM broadcasts');
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<BroadcastRow>(
      'SELECT * FROM broadcasts ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?',
      [pageSize, norm.offset],
    );
    return {
      items: rows.map(toBroadcast),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  /** Count eligible non-banned recipients for a given audience segment. */
  async countAudience(audience: BroadcastAudience): Promise<number> {
    const now = this.clock.now();
    const f = audienceFilterSql(audience, now);
    const row = await this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM users u${f.join} WHERE ${f.where}`,
      f.params,
    );
    return Number(row?.n ?? 0);
  }

  /**
   * Keyset-paginated recipient batch strictly after `afterUserId`.
   * O(log N), never drifts or skips users when new registrations occur mid-broadcast.
   */
  async listRecipientBatch(
    audience: BroadcastAudience,
    afterUserId: number,
    limit: number,
  ): Promise<number[]> {
    const now = this.clock.now();
    const f = audienceFilterSql(audience, now);
    const rows = await this.db.all<{ id: number }>(
      `SELECT u.id FROM users u${f.join}
        WHERE ${f.where} AND u.id > ?
        ORDER BY u.id ASC
        LIMIT ?`,
      [...f.params, afterUserId, limit],
    );
    return rows.map((r) => Number(r.id));
  }

  /** Single-statement atomic transition from `draft` to `queued`. */
  async markQueued(id: number, totalRecipients: number): Promise<Broadcast | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE broadcasts
          SET status = 'queued',
              total_recipients = ?,
              updated_at = ?
        WHERE id = ? AND status = 'draft'
        RETURNING *`,
      [totalRecipients, now, id],
    );
    return res.rows[0] ? toBroadcast(res.rows[0] as unknown as BroadcastRow) : null;
  }

  /** Mark `queued` -> `running` on first wave (idempotent if already `running`). */
  async markRunning(id: number): Promise<Broadcast | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE broadcasts
          SET status = 'running',
              started_at = COALESCE(started_at, ?),
              updated_at = ?
        WHERE id = ? AND status IN ('queued', 'running')
        RETURNING *`,
      [now, now, id],
    );
    return res.rows[0] ? toBroadcast(res.rows[0] as unknown as BroadcastRow) : null;
  }

  /** Atomically checkpoint keyset cursor and batch delivery counters. */
  async recordBatchProgress(
    id: number,
    delta: {
      cursorUserId: number;
      sent: number;
      blocked: number;
      failed: number;
      lastError?: string | null;
    },
  ): Promise<Broadcast | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE broadcasts
          SET last_cursor_user_id = CASE WHEN ? > last_cursor_user_id THEN ? ELSE last_cursor_user_id END,
              sent_count = sent_count + ?,
              blocked_count = blocked_count + ?,
              failed_count = failed_count + ?,
              last_error = COALESCE(?, last_error),
              updated_at = ?
        WHERE id = ?
        RETURNING *`,
      [
        delta.cursorUserId,
        delta.cursorUserId,
        delta.sent,
        delta.blocked,
        delta.failed,
        delta.lastError ? delta.lastError.slice(0, 400) : null,
        now,
        id,
      ],
    );
    return res.rows[0] ? toBroadcast(res.rows[0] as unknown as BroadcastRow) : null;
  }

  async markCompleted(id: number): Promise<Broadcast | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE broadcasts
          SET status = 'completed',
              finished_at = ?,
              updated_at = ?
        WHERE id = ? AND status IN ('queued', 'running')
        RETURNING *`,
      [now, now, id],
    );
    return res.rows[0] ? toBroadcast(res.rows[0] as unknown as BroadcastRow) : null;
  }

  /** Cancel a draft, queued, or running broadcast atomically. */
  async cancel(id: number): Promise<Broadcast | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE broadcasts
          SET status = 'cancelled',
              finished_at = ?,
              updated_at = ?
        WHERE id = ? AND status IN ('draft', 'queued', 'running')
        RETURNING *`,
      [now, now, id],
    );
    return res.rows[0] ? toBroadcast(res.rows[0] as unknown as BroadcastRow) : null;
  }

  async countByStatus(): Promise<Record<BroadcastStatus, number>> {
    const rows = await this.db.all<{ status: BroadcastStatus; n: number }>(
      'SELECT status, COUNT(*) AS n FROM broadcasts GROUP BY status',
    );
    const out: Record<BroadcastStatus, number> = {
      draft: 0,
      queued: 0,
      running: 0,
      completed: 0,
      cancelled: 0,
      failed: 0,
    };
    for (const r of rows) out[r.status] = Number(r.n);
    return out;
  }
}
