import type { Clock, SqlDriver, SqlValue } from '../ports.js';
import { normalizePage, type PageResult } from './repositories.js';

export type ChannelStatus = 'active' | 'paused' | 'permissions_error' | 'archived';
export type PublishMode = 'auto' | 'manual';
export type WritingStyle = 'concise' | 'detailed' | 'news' | 'casual' | 'formal';
export type MediaMode = 'auto' | 'photo_only' | 'text_only';
export type QaTriggerMode = 'reply' | 'mention';

export interface ChannelContentConfig {
  topics: string[];
  style: WritingStyle;
  customStyle: string | null;
  signature: string | null;
  aiPrompt: string | null;
  adFilterEnabled: boolean;
  minRelevanceScore: number;
  maxWords: number;
  hashtagsEnabled: boolean;
  maxHashtags: number;
  includeSourceLink: boolean;
  mediaMode: MediaMode;
  blockedKeywords: string[];
  qaEnabled: boolean;
  qaTriggerMode: QaTriggerMode;
  qaCooldownSec: number;
  qaMaxAnswerWords: number;
  qaOnlyTrackedPosts: boolean;
  qaSystemPrompt: string | null;
  preferredModelId: string | null;
  preferPrivateAi: boolean;
  continueReadingEnabled: boolean;
}

export const DEFAULT_CONTENT_CONFIG: ChannelContentConfig = {
  topics: [],
  style: 'news',
  customStyle: null,
  signature: null,
  aiPrompt: null,
  adFilterEnabled: true,
  minRelevanceScore: 60,
  maxWords: 250,
  hashtagsEnabled: true,
  maxHashtags: 5,
  includeSourceLink: true,
  mediaMode: 'auto',
  blockedKeywords: [],
  qaEnabled: false,
  qaTriggerMode: 'reply',
  qaCooldownSec: 30,
  qaMaxAnswerWords: 150,
  qaOnlyTrackedPosts: false,
  qaSystemPrompt: null,
  preferredModelId: null,
  preferPrivateAi: true,
  continueReadingEnabled: true,
};

export function normalizeContentConfig(raw: unknown): ChannelContentConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const style =
    obj.style === 'concise' ||
    obj.style === 'detailed' ||
    obj.style === 'news' ||
    obj.style === 'casual' ||
    obj.style === 'formal'
      ? obj.style
      : DEFAULT_CONTENT_CONFIG.style;
  const mediaMode =
    obj.mediaMode === 'auto' || obj.mediaMode === 'photo_only' || obj.mediaMode === 'text_only'
      ? obj.mediaMode
      : DEFAULT_CONTENT_CONFIG.mediaMode;
  const qaTriggerMode: QaTriggerMode =
    obj.qaTriggerMode === 'reply' || obj.qaTriggerMode === 'mention'
      ? obj.qaTriggerMode
      : DEFAULT_CONTENT_CONFIG.qaTriggerMode;
  return {
    topics: Array.isArray(obj.topics)
      ? obj.topics.filter((x): x is string => typeof x === 'string')
      : [],
    style,
    customStyle:
      typeof obj.customStyle === 'string' && obj.customStyle.trim()
        ? obj.customStyle.trim().slice(0, 120)
        : null,
    signature: typeof obj.signature === 'string' && obj.signature.trim() ? obj.signature : null,
    aiPrompt: typeof obj.aiPrompt === 'string' && obj.aiPrompt.trim() ? obj.aiPrompt : null,
    adFilterEnabled:
      typeof obj.adFilterEnabled === 'boolean'
        ? obj.adFilterEnabled
        : DEFAULT_CONTENT_CONFIG.adFilterEnabled,
    minRelevanceScore:
      typeof obj.minRelevanceScore === 'number' && Number.isFinite(obj.minRelevanceScore)
        ? Math.min(100, Math.max(0, Math.round(obj.minRelevanceScore)))
        : DEFAULT_CONTENT_CONFIG.minRelevanceScore,
    maxWords:
      typeof obj.maxWords === 'number' && Number.isFinite(obj.maxWords)
        ? Math.min(2000, Math.max(30, Math.round(obj.maxWords)))
        : DEFAULT_CONTENT_CONFIG.maxWords,
    hashtagsEnabled:
      typeof obj.hashtagsEnabled === 'boolean'
        ? obj.hashtagsEnabled
        : DEFAULT_CONTENT_CONFIG.hashtagsEnabled,
    maxHashtags:
      typeof obj.maxHashtags === 'number' && Number.isFinite(obj.maxHashtags)
        ? Math.min(15, Math.max(0, Math.round(obj.maxHashtags)))
        : DEFAULT_CONTENT_CONFIG.maxHashtags,
    includeSourceLink:
      typeof obj.includeSourceLink === 'boolean'
        ? obj.includeSourceLink
        : DEFAULT_CONTENT_CONFIG.includeSourceLink,
    mediaMode,
    blockedKeywords: Array.isArray(obj.blockedKeywords)
      ? obj.blockedKeywords.filter((x): x is string => typeof x === 'string')
      : [],
    qaEnabled:
      typeof obj.qaEnabled === 'boolean' ? obj.qaEnabled : DEFAULT_CONTENT_CONFIG.qaEnabled,
    qaTriggerMode,
    qaCooldownSec:
      typeof obj.qaCooldownSec === 'number' && Number.isFinite(obj.qaCooldownSec)
        ? Math.min(3600, Math.max(5, Math.round(obj.qaCooldownSec)))
        : DEFAULT_CONTENT_CONFIG.qaCooldownSec,
    qaMaxAnswerWords:
      typeof obj.qaMaxAnswerWords === 'number' && Number.isFinite(obj.qaMaxAnswerWords)
        ? Math.min(600, Math.max(30, Math.round(obj.qaMaxAnswerWords)))
        : DEFAULT_CONTENT_CONFIG.qaMaxAnswerWords,
    qaOnlyTrackedPosts:
      typeof obj.qaOnlyTrackedPosts === 'boolean'
        ? obj.qaOnlyTrackedPosts
        : DEFAULT_CONTENT_CONFIG.qaOnlyTrackedPosts,
    qaSystemPrompt:
      typeof obj.qaSystemPrompt === 'string' && obj.qaSystemPrompt.trim()
        ? obj.qaSystemPrompt.trim().slice(0, 1000)
        : null,
    preferredModelId:
      typeof obj.preferredModelId === 'string' && obj.preferredModelId.trim()
        ? obj.preferredModelId.trim().slice(0, 140)
        : null,
    preferPrivateAi:
      typeof obj.preferPrivateAi === 'boolean'
        ? obj.preferPrivateAi
        : DEFAULT_CONTENT_CONFIG.preferPrivateAi,
    continueReadingEnabled:
      typeof obj.continueReadingEnabled === 'boolean'
        ? obj.continueReadingEnabled
        : DEFAULT_CONTENT_CONFIG.continueReadingEnabled,
  };
}

export interface Channel {
  id: number;
  telegramChatId: number;
  ownerUserId: number;
  title: string;
  username: string | null;
  linkedChatId: number | null;
  status: ChannelStatus;
  botCanPost: boolean;
  botCanEdit: boolean;
  botCanDelete: boolean;
  permissionError: string | null;
  permissionsCheckedAt: number | null;
  language: string;
  timezone: string;
  publishMode: PublishMode;
  quietHoursStart: number | null;
  quietHoursEnd: number | null;
  contentConfig: ChannelContentConfig;
  createdAt: number;
  updatedAt: number;
}

interface ChannelRow {
  id: number;
  telegram_chat_id: number;
  owner_user_id: number;
  title: string;
  username: string | null;
  linked_chat_id: number | null;
  status: ChannelStatus;
  bot_can_post: number;
  bot_can_edit: number;
  bot_can_delete: number;
  permission_error: string | null;
  permissions_checked_at: number | null;
  language: string;
  timezone: string;
  publish_mode: PublishMode;
  quiet_hours_start: number | null;
  quiet_hours_end: number | null;
  content_config: string;
  created_at: number;
  updated_at: number;
}

function toChannel(r: ChannelRow): Channel {
  let parsed: unknown = {};
  try {
    parsed = JSON.parse(r.content_config || '{}');
  } catch {
    parsed = {};
  }
  return {
    id: Number(r.id),
    telegramChatId: Number(r.telegram_chat_id),
    ownerUserId: Number(r.owner_user_id),
    title: r.title,
    username: r.username,
    linkedChatId: r.linked_chat_id === null ? null : Number(r.linked_chat_id),
    status: r.status,
    botCanPost: Number(r.bot_can_post) !== 0,
    botCanEdit: Number(r.bot_can_edit) !== 0,
    botCanDelete: Number(r.bot_can_delete) !== 0,
    permissionError: r.permission_error,
    permissionsCheckedAt:
      r.permissions_checked_at === null ? null : Number(r.permissions_checked_at),
    language: r.language,
    timezone: r.timezone,
    publishMode: r.publish_mode,
    quietHoursStart: r.quiet_hours_start === null ? null : Number(r.quiet_hours_start),
    quietHoursEnd: r.quiet_hours_end === null ? null : Number(r.quiet_hours_end),
    contentConfig: normalizeContentConfig(parsed),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

export interface CreateChannelInput {
  telegramChatId: number;
  ownerUserId: number;
  title: string;
  username: string | null;
  linkedChatId: number | null;
  botCanPost: boolean;
  botCanEdit: boolean;
  botCanDelete: boolean;
  language: string;
  timezone: string;
}

export class ChannelRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async create(input: CreateChannelInput): Promise<Channel> {
    const now = this.clock.now();
    const res = await this.db.run(
      `INSERT INTO channels (
         telegram_chat_id, owner_user_id, title, username, linked_chat_id, status,
         bot_can_post, bot_can_edit, bot_can_delete, permission_error, permissions_checked_at,
         language, timezone, publish_mode, content_config, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, NULL, ?, ?, ?, 'manual', ?, ?, ?)
       RETURNING *`,
      [
        input.telegramChatId,
        input.ownerUserId,
        input.title,
        input.username,
        input.linkedChatId,
        input.botCanPost ? 1 : 0,
        input.botCanEdit ? 1 : 0,
        input.botCanDelete ? 1 : 0,
        now,
        input.language,
        input.timezone,
        JSON.stringify(DEFAULT_CONTENT_CONFIG),
        now,
        now,
      ],
    );
    return toChannel(res.rows[0] as unknown as ChannelRow);
  }

  async getById(id: number): Promise<Channel | null> {
    const row = await this.db.get<ChannelRow>('SELECT * FROM channels WHERE id = ?', [id]);
    return row ? toChannel(row) : null;
  }

  async getByTelegramChatId(telegramChatId: number): Promise<Channel | null> {
    const row = await this.db.get<ChannelRow>('SELECT * FROM channels WHERE telegram_chat_id = ?', [
      telegramChatId,
    ]);
    return row ? toChannel(row) : null;
  }

  async getByLinkedChatId(linkedChatId: number): Promise<Channel | null> {
    const row = await this.db.get<ChannelRow>(
      "SELECT * FROM channels WHERE linked_chat_id = ? AND status <> 'archived' ORDER BY id DESC LIMIT 1",
      [linkedChatId],
    );
    return row ? toChannel(row) : null;
  }

  async countNonArchivedByOwner(ownerUserId: number): Promise<number> {
    const row = await this.db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM channels WHERE owner_user_id = ? AND status <> 'archived'",
      [ownerUserId],
    );
    return Number(row?.n ?? 0);
  }

  async listByOwner(
    ownerUserId: number,
    page = 1,
    pageSize = 6,
    includeArchived = false,
  ): Promise<PageResult<Channel>> {
    const where = includeArchived
      ? ' WHERE owner_user_id = ?'
      : " WHERE owner_user_id = ? AND status <> 'archived'";
    const countRow = await this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM channels${where}`,
      [ownerUserId],
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<ChannelRow>(
      `SELECT * FROM channels${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
      [ownerUserId, pageSize, norm.offset],
    );
    return {
      items: rows.map(toChannel),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  async listAll(
    filter: 'all' | ChannelStatus = 'all',
    page = 1,
    pageSize = 6,
  ): Promise<PageResult<Channel>> {
    const where = filter === 'all' ? '' : ' WHERE status = ?';
    const params: SqlValue[] = filter === 'all' ? [] : [filter];
    const countRow = await this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM channels${where}`,
      params,
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<ChannelRow>(
      `SELECT * FROM channels${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, norm.offset],
    );
    return {
      items: rows.map(toChannel),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  async updateMetadataAndPermissions(
    id: number,
    data: {
      title?: string;
      username?: string | null;
      linkedChatId?: number | null;
      status: ChannelStatus;
      botCanPost: boolean;
      botCanEdit: boolean;
      botCanDelete: boolean;
      permissionError: string | null;
    },
  ): Promise<Channel | null> {
    const now = this.clock.now();
    const sets: string[] = [
      'status = ?',
      'bot_can_post = ?',
      'bot_can_edit = ?',
      'bot_can_delete = ?',
      'permission_error = ?',
      'permissions_checked_at = ?',
      'updated_at = ?',
    ];
    const params: SqlValue[] = [
      data.status,
      data.botCanPost ? 1 : 0,
      data.botCanEdit ? 1 : 0,
      data.botCanDelete ? 1 : 0,
      data.permissionError,
      now,
      now,
    ];
    if (data.title !== undefined) {
      sets.push('title = ?');
      params.push(data.title);
    }
    if (data.username !== undefined) {
      sets.push('username = ?');
      params.push(data.username);
    }
    if (data.linkedChatId !== undefined) {
      sets.push('linked_chat_id = ?');
      params.push(data.linkedChatId);
    }
    params.push(id);
    const res = await this.db.run(
      `UPDATE channels SET ${sets.join(', ')} WHERE id = ? RETURNING *`,
      params,
    );
    return res.rows[0] ? toChannel(res.rows[0] as unknown as ChannelRow) : null;
  }

  /** Non-disruptive live username refresh when Telegram reports a renamed channel handle. */
  async updateUsername(id: number, username: string | null): Promise<void> {
    await this.db.run('UPDATE channels SET username = ?, updated_at = ? WHERE id = ?', [
      username,
      this.clock.now(),
      id,
    ]);
  }

  async updateLinkedChatId(id: number, linkedChatId: number | null): Promise<Channel | null> {
    const res = await this.db.run(
      'UPDATE channels SET linked_chat_id = ?, updated_at = ? WHERE id = ? RETURNING *',
      [linkedChatId, this.clock.now(), id],
    );
    return res.rows[0] ? toChannel(res.rows[0] as unknown as ChannelRow) : null;
  }

  async updateConfig(
    id: number,
    patch: Partial<{
      status: ChannelStatus;
      language: string;
      timezone: string;
      publishMode: PublishMode;
      quietHoursStart: number | null;
      quietHoursEnd: number | null;
      contentConfig: ChannelContentConfig;
    }>,
  ): Promise<Channel | null> {
    const sets: string[] = [];
    const params: SqlValue[] = [];
    const add = (col: string, val: SqlValue) => {
      sets.push(`${col} = ?`);
      params.push(val);
    };
    if (patch.status !== undefined) add('status', patch.status);
    if (patch.language !== undefined) add('language', patch.language);
    if (patch.timezone !== undefined) add('timezone', patch.timezone);
    if (patch.publishMode !== undefined) add('publish_mode', patch.publishMode);
    if (patch.quietHoursStart !== undefined) add('quiet_hours_start', patch.quietHoursStart);
    if (patch.quietHoursEnd !== undefined) add('quiet_hours_end', patch.quietHoursEnd);
    if (patch.contentConfig !== undefined)
      add('content_config', JSON.stringify(patch.contentConfig));
    if (sets.length === 0) return this.getById(id);

    add('updated_at', this.clock.now());
    params.push(id);
    const res = await this.db.run(
      `UPDATE channels SET ${sets.join(', ')} WHERE id = ? RETURNING *`,
      params,
    );
    return res.rows[0] ? toChannel(res.rows[0] as unknown as ChannelRow) : null;
  }

  async setOwner(
    id: number,
    newOwnerUserId: number,
    status?: ChannelStatus,
  ): Promise<Channel | null> {
    const now = this.clock.now();
    const res = status
      ? await this.db.run(
          'UPDATE channels SET owner_user_id = ?, status = ?, updated_at = ? WHERE id = ? RETURNING *',
          [newOwnerUserId, status, now, id],
        )
      : await this.db.run(
          'UPDATE channels SET owner_user_id = ?, updated_at = ? WHERE id = ? RETURNING *',
          [newOwnerUserId, now, id],
        );
    return res.rows[0] ? toChannel(res.rows[0] as unknown as ChannelRow) : null;
  }

  async countByStatus(): Promise<Record<ChannelStatus, number>> {
    const rows = await this.db.all<{ status: ChannelStatus; n: number }>(
      'SELECT status, COUNT(*) AS n FROM channels GROUP BY status',
    );
    const out: Record<ChannelStatus, number> = {
      active: 0,
      paused: 0,
      permissions_error: 0,
      archived: 0,
    };
    for (const r of rows) out[r.status] = Number(r.n);
    return out;
  }
}

// ---------------------------------------------------------------------------
// Secure One-Time Channel Ownership Transfer & Recovery Tokens (SHA-256 Hashed)
// ---------------------------------------------------------------------------

export type ChannelTokenKind = 'transfer' | 'recovery';

export interface ChannelToken {
  id: number;
  channelId: number;
  kind: ChannelTokenKind;
  tokenHash: string;
  issuedBy: number;
  targetUserId: number | null;
  expiresAt: number;
  consumedAt: number | null;
  consumedBy: number | null;
  revokedAt: number | null;
  createdAt: number;
}

interface TokenRow {
  id: number;
  channel_id: number;
  kind: ChannelTokenKind;
  token_hash: string;
  issued_by: number;
  target_user_id: number | null;
  expires_at: number;
  consumed_at: number | null;
  consumed_by: number | null;
  revoked_at: number | null;
  created_at: number;
}

function toToken(r: TokenRow): ChannelToken {
  return {
    id: Number(r.id),
    channelId: Number(r.channel_id),
    kind: r.kind,
    tokenHash: r.token_hash,
    issuedBy: Number(r.issued_by),
    targetUserId: r.target_user_id === null ? null : Number(r.target_user_id),
    expiresAt: Number(r.expires_at),
    consumedAt: r.consumed_at === null ? null : Number(r.consumed_at),
    consumedBy: r.consumed_by === null ? null : Number(r.consumed_by),
    revokedAt: r.revoked_at === null ? null : Number(r.revoked_at),
    createdAt: Number(r.created_at),
  };
}

export class ChannelTokenRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async create(input: {
    channelId: number;
    kind: ChannelTokenKind;
    tokenHash: string;
    issuedBy: number;
    targetUserId?: number | null;
    expiresAt: number;
  }): Promise<ChannelToken> {
    const now = this.clock.now();
    const res = await this.db.run(
      `INSERT INTO channel_tokens (
         channel_id, kind, token_hash, issued_by, target_user_id, expires_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)
       RETURNING *`,
      [
        input.channelId,
        input.kind,
        input.tokenHash,
        input.issuedBy,
        input.targetUserId ?? null,
        input.expiresAt,
        now,
      ],
    );
    return toToken(res.rows[0] as unknown as TokenRow);
  }

  async getByHash(tokenHash: string): Promise<ChannelToken | null> {
    const row = await this.db.get<TokenRow>('SELECT * FROM channel_tokens WHERE token_hash = ?', [
      tokenHash,
    ]);
    return row ? toToken(row) : null;
  }

  async revokeActive(channelId: number, kind?: ChannelTokenKind): Promise<number> {
    const now = this.clock.now();
    if (kind) {
      const res = await this.db.run(
        `UPDATE channel_tokens SET revoked_at = ?
          WHERE channel_id = ? AND kind = ? AND consumed_at IS NULL AND revoked_at IS NULL`,
        [now, channelId, kind],
      );
      return res.rowsAffected;
    }
    const res = await this.db.run(
      `UPDATE channel_tokens SET revoked_at = ?
        WHERE channel_id = ? AND consumed_at IS NULL AND revoked_at IS NULL`,
      [now, channelId],
    );
    return res.rowsAffected;
  }

  /**
   * Atomically consume a valid, unexpired, unrevoked one-time token in ONE SQL statement.
   * Returns null if token does not exist, was already used, was revoked, expired,
   * or is locked to a different target_user_id.
   */
  async consumeByHashAtomic(
    tokenHash: string,
    consumerUserId: number,
  ): Promise<ChannelToken | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE channel_tokens
          SET consumed_at = ?, consumed_by = ?
        WHERE token_hash = ?
          AND consumed_at IS NULL
          AND revoked_at IS NULL
          AND expires_at > ?
          AND (target_user_id IS NULL OR target_user_id = ?)
        RETURNING *`,
      [now, consumerUserId, tokenHash, now, consumerUserId],
    );
    return res.rows[0] ? toToken(res.rows[0] as unknown as TokenRow) : null;
  }

  async pruneExpired(limit = 500): Promise<number> {
    const cutoff = this.clock.now() - 86_400; // keep expired tokens 24h for debugging
    const res = await this.db.run(
      `DELETE FROM channel_tokens WHERE id IN (
         SELECT id FROM channel_tokens WHERE expires_at < ? ORDER BY id LIMIT ?)`,
      [cutoff, limit],
    );
    return res.rowsAffected;
  }
}
