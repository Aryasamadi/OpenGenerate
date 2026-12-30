import type { Locale } from '../i18n/index.js';
import type { Clock, SqlDriver, SqlValue } from '../ports.js';
import { normalizePage, type PageResult } from './repositories.js';

// ---------------------------------------------------------------------------
// Support Tickets
// ---------------------------------------------------------------------------

export type TicketStatus = 'open' | 'answered' | 'closed';
export type TicketFilter = 'all' | TicketStatus;

export interface SupportTicket {
  id: number;
  userId: number;
  subject: string;
  status: TicketStatus;
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
  closedBy: number | null;
}

export interface SupportMessage {
  id: number;
  ticketId: number;
  senderId: number;
  senderRole: 'user' | 'admin';
  body: string;
  createdAt: number;
}

interface TicketRow {
  id: number;
  user_id: number;
  subject: string;
  status: TicketStatus;
  created_at: number;
  updated_at: number;
  closed_at: number | null;
  closed_by: number | null;
}

interface MessageRow {
  id: number;
  ticket_id: number;
  sender_id: number;
  sender_role: 'user' | 'admin';
  body: string;
  created_at: number;
}

function toTicket(r: TicketRow): SupportTicket {
  return {
    id: Number(r.id),
    userId: Number(r.user_id),
    subject: r.subject,
    status: r.status,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    closedAt: r.closed_at === null ? null : Number(r.closed_at),
    closedBy: r.closed_by === null ? null : Number(r.closed_by),
  };
}

function toMessage(r: MessageRow): SupportMessage {
  return {
    id: Number(r.id),
    ticketId: Number(r.ticket_id),
    senderId: Number(r.sender_id),
    senderRole: r.sender_role,
    body: r.body,
    createdAt: Number(r.created_at),
  };
}

export class SupportTicketRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async create(userId: number, subject: string, firstBody: string): Promise<SupportTicket> {
    const now = this.clock.now();
    const res = await this.db.run(
      `INSERT INTO support_tickets (user_id, subject, status, created_at, updated_at)
       VALUES (?, ?, 'open', ?, ?)
       RETURNING *`,
      [userId, subject, now, now],
    );
    const ticket = toTicket(res.rows[0] as unknown as TicketRow);
    await this.db.run(
      `INSERT INTO support_messages (ticket_id, sender_id, sender_role, body, created_at)
       VALUES (?, ?, 'user', ?, ?)`,
      [ticket.id, userId, firstBody, now],
    );
    return ticket;
  }

  async getById(id: number): Promise<SupportTicket | null> {
    const row = await this.db.get<TicketRow>('SELECT * FROM support_tickets WHERE id = ?', [id]);
    return row ? toTicket(row) : null;
  }

  async addMessage(
    ticketId: number,
    senderId: number,
    senderRole: 'user' | 'admin',
    body: string,
    nextStatus: TicketStatus,
  ): Promise<SupportMessage> {
    const now = this.clock.now();
    const res = await this.db.run(
      `INSERT INTO support_messages (ticket_id, sender_id, sender_role, body, created_at)
       VALUES (?, ?, ?, ?, ?)
       RETURNING *`,
      [ticketId, senderId, senderRole, body, now],
    );
    await this.db.run(
      `UPDATE support_tickets
          SET status = ?, updated_at = ?, closed_at = NULL, closed_by = NULL
        WHERE id = ?`,
      [nextStatus, now, ticketId],
    );
    return toMessage(res.rows[0] as unknown as MessageRow);
  }

  async setStatus(ticketId: number, status: TicketStatus, actorId: number): Promise<void> {
    const now = this.clock.now();
    if (status === 'closed') {
      await this.db.run(
        'UPDATE support_tickets SET status = ?, updated_at = ?, closed_at = ?, closed_by = ? WHERE id = ?',
        [status, now, now, actorId, ticketId],
      );
    } else {
      await this.db.run(
        'UPDATE support_tickets SET status = ?, updated_at = ?, closed_at = NULL, closed_by = NULL WHERE id = ?',
        [status, now, ticketId],
      );
    }
  }

  async listMessages(ticketId: number, limit = 15): Promise<SupportMessage[]> {
    const rows = await this.db.all<MessageRow>(
      'SELECT * FROM support_messages WHERE ticket_id = ? ORDER BY id DESC LIMIT ?',
      [ticketId, limit],
    );
    return rows.reverse().map(toMessage);
  }

  async listByUser(userId: number, page = 1, pageSize = 6): Promise<PageResult<SupportTicket>> {
    const countRow = await this.db.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM support_tickets WHERE user_id = ?',
      [userId],
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<TicketRow>(
      'SELECT * FROM support_tickets WHERE user_id = ? ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?',
      [userId, pageSize, norm.offset],
    );
    return {
      items: rows.map(toTicket),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  async listAll(
    filter: TicketFilter = 'open',
    page = 1,
    pageSize = 6,
  ): Promise<PageResult<SupportTicket>> {
    const where = filter === 'all' ? '' : ' WHERE status = ?';
    const params: SqlValue[] = filter === 'all' ? [] : [filter];
    const countRow = await this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM support_tickets${where}`,
      params,
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<TicketRow>(
      `SELECT * FROM support_tickets${where} ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, norm.offset],
    );
    return {
      items: rows.map(toTicket),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  async countActiveByUser(userId: number): Promise<number> {
    const row = await this.db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM support_tickets WHERE user_id = ? AND status <> 'closed'",
      [userId],
    );
    return Number(row?.n ?? 0);
  }

  async countByStatus(): Promise<Record<TicketStatus, number>> {
    const rows = await this.db.all<{ status: TicketStatus; n: number }>(
      'SELECT status, COUNT(*) AS n FROM support_tickets GROUP BY status',
    );
    const out: Record<TicketStatus, number> = { open: 0, answered: 0, closed: 0 };
    for (const r of rows) out[r.status] = Number(r.n);
    return out;
  }
}

// ---------------------------------------------------------------------------
// Mandatory Channels (Language-Scoped Membership Requirements)
// ---------------------------------------------------------------------------

export type LocaleScope = 'all' | Locale;

export interface MandatoryChannel {
  id: number;
  chatId: string;
  title: string;
  inviteUrl: string;
  localeScope: LocaleScope;
  isActive: boolean;
  createdAt: number;
  updatedAt: number;
  createdBy: number | null;
}

interface MandatoryChannelRow {
  id: number;
  chat_id: string;
  title: string;
  invite_url: string;
  locale_scope: LocaleScope;
  is_active: number;
  created_at: number;
  updated_at: number;
  created_by: number | null;
}

function toMandatoryChannel(r: MandatoryChannelRow): MandatoryChannel {
  return {
    id: Number(r.id),
    chatId: r.chat_id,
    title: r.title,
    inviteUrl: r.invite_url,
    localeScope: r.locale_scope,
    isActive: Number(r.is_active) !== 0,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    createdBy: r.created_by === null ? null : Number(r.created_by),
  };
}

export class MandatoryChannelRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async upsert(input: {
    chatId: string;
    title: string;
    inviteUrl: string;
    localeScope: LocaleScope;
    createdBy: number;
  }): Promise<MandatoryChannel> {
    const now = this.clock.now();
    const res = await this.db.run(
      `INSERT INTO mandatory_channels (chat_id, title, invite_url, locale_scope, is_active, created_at, updated_at, created_by)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?)
       ON CONFLICT (chat_id, locale_scope) DO UPDATE SET
         title = excluded.title,
         invite_url = excluded.invite_url,
         is_active = 1,
         updated_at = excluded.updated_at
       RETURNING *`,
      [input.chatId, input.title, input.inviteUrl, input.localeScope, now, now, input.createdBy],
    );
    return toMandatoryChannel(res.rows[0] as unknown as MandatoryChannelRow);
  }

  async getById(id: number): Promise<MandatoryChannel | null> {
    const row = await this.db.get<MandatoryChannelRow>(
      'SELECT * FROM mandatory_channels WHERE id = ?',
      [id],
    );
    return row ? toMandatoryChannel(row) : null;
  }

  async listAll(page = 1, pageSize = 6): Promise<PageResult<MandatoryChannel>> {
    const countRow = await this.db.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM mandatory_channels',
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<MandatoryChannelRow>(
      'SELECT * FROM mandatory_channels ORDER BY id DESC LIMIT ? OFFSET ?',
      [pageSize, norm.offset],
    );
    return {
      items: rows.map(toMandatoryChannel),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  async listActiveForLocale(locale: Locale): Promise<MandatoryChannel[]> {
    const rows = await this.db.all<MandatoryChannelRow>(
      "SELECT * FROM mandatory_channels WHERE is_active = 1 AND (locale_scope = 'all' OR locale_scope = ?) ORDER BY id ASC",
      [locale],
    );
    return rows.map(toMandatoryChannel);
  }

  async setActive(id: number, active: boolean): Promise<boolean> {
    const res = await this.db.run(
      'UPDATE mandatory_channels SET is_active = ?, updated_at = ? WHERE id = ?',
      [active ? 1 : 0, this.clock.now(), id],
    );
    return res.rowsAffected === 1;
  }

  async delete(id: number): Promise<boolean> {
    const res = await this.db.run('DELETE FROM mandatory_channels WHERE id = ?', [id]);
    return res.rowsAffected === 1;
  }

  async countActive(): Promise<number> {
    const row = await this.db.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM mandatory_channels WHERE is_active = 1',
    );
    return Number(row?.n ?? 0);
  }
}

// ---------------------------------------------------------------------------
// Dynamic UI Text Overrides (Persian & English)
// ---------------------------------------------------------------------------

export interface UiTextOverride {
  locale: Locale;
  textKey: string;
  value: string;
  updatedAt: number;
  updatedBy: number | null;
}

export class UiTextOverrideRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async getLocaleMap(locale: Locale): Promise<Record<string, string>> {
    const rows = await this.db.all<{ text_key: string; value: string }>(
      'SELECT text_key, value FROM ui_text_overrides WHERE locale = ?',
      [locale],
    );
    const out: Record<string, string> = {};
    for (const r of rows) out[r.text_key] = r.value;
    return out;
  }

  async get(locale: Locale, key: string): Promise<UiTextOverride | null> {
    const row = await this.db.get<{
      locale: Locale;
      text_key: string;
      value: string;
      updated_at: number;
      updated_by: number | null;
    }>('SELECT * FROM ui_text_overrides WHERE locale = ? AND text_key = ?', [locale, key]);
    if (!row) return null;
    return {
      locale: row.locale,
      textKey: row.text_key,
      value: row.value,
      updatedAt: Number(row.updated_at),
      updatedBy: row.updated_by === null ? null : Number(row.updated_by),
    };
  }

  async set(locale: Locale, key: string, value: string, updatedBy: number): Promise<void> {
    await this.db.run(
      `INSERT INTO ui_text_overrides (locale, text_key, value, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (locale, text_key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at,
         updated_by = excluded.updated_by`,
      [locale, key, value, this.clock.now(), updatedBy],
    );
  }

  async delete(locale: Locale, key: string): Promise<boolean> {
    const res = await this.db.run(
      'DELETE FROM ui_text_overrides WHERE locale = ? AND text_key = ?',
      [locale, key],
    );
    return res.rowsAffected === 1;
  }

  async countAll(): Promise<number> {
    const row = await this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM ui_text_overrides');
    return Number(row?.n ?? 0);
  }
}
