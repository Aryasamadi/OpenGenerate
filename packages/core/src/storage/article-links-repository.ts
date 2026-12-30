import type { Clock, SqlDriver } from '../ports.js';
import { encodeBase64Url } from '../security/crypto.js';

export interface ArticleLink {
  id: number;
  token: string;
  postId: number;
  channelId: number;
  telegramChatId: number;
  telegramMessageId: number;
  channelUsernameSnapshot: string | null;
  title: string;
  fullBodyHtml: string;
  sourceUrl: string | null;
  mediaType: 'photo' | 'video' | null;
  mediaUrl: string | null;
  isPublicChannel: boolean;
  expiresAt: number | null;
  isActive: boolean;
  viewsCount: number;
  createdAt: number;
  updatedAt: number;
}

interface ArticleLinkRow {
  id: number;
  token: string;
  post_id: number;
  channel_id: number;
  telegram_chat_id: number;
  telegram_message_id: number;
  channel_username_snapshot: string | null;
  title: string;
  full_body_html: string;
  source_url: string | null;
  media_type: 'photo' | 'video' | null;
  media_url: string | null;
  is_public_channel: number;
  expires_at: number | null;
  is_active: number;
  views_count: number;
  created_at: number;
  updated_at: number;
}

function toArticleLink(r: ArticleLinkRow): ArticleLink {
  return {
    id: Number(r.id),
    token: r.token,
    postId: Number(r.post_id),
    channelId: Number(r.channel_id),
    telegramChatId: Number(r.telegram_chat_id),
    telegramMessageId: Number(r.telegram_message_id),
    channelUsernameSnapshot: r.channel_username_snapshot,
    title: r.title,
    fullBodyHtml: r.full_body_html,
    sourceUrl: r.source_url,
    mediaType: r.media_type,
    mediaUrl: r.media_url,
    isPublicChannel: Number(r.is_public_channel) !== 0,
    expiresAt: r.expires_at === null ? null : Number(r.expires_at),
    isActive: Number(r.is_active) !== 0,
    viewsCount: Number(r.views_count),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

/**
 * Generate a 128-bit opaque URL-safe token for Telegram deep links (`art_<token>`).
 * 16 random bytes encode to 22 base64url chars, so `art_<token>` is 26 chars (well within Telegram's 64-char limit)
 * and never leaks internal database IDs.
 */
export function generateOpaqueArticleToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return encodeBase64Url(bytes);
}

/**
 * Build the exact Telegram URL pointing to a specific channel post (NOT the channel homepage).
 * - Public channel (has `@username`): `https://t.me/<username>/<message_id>`
 * - Private channel (`-100<internal_id>`): `https://t.me/c/<internal_id>/<message_id>`
 * Returns `null` if coordinates are invalid so we never render a broken link.
 */
export function buildTelegramPostUrl(
  telegramChatId: number | null | undefined,
  telegramMessageId: number | null | undefined,
  username?: string | null,
): string | null {
  if (
    typeof telegramMessageId !== 'number' ||
    !Number.isSafeInteger(telegramMessageId) ||
    telegramMessageId <= 0
  ) {
    return null;
  }
  const cleanHandle = (username ?? '').replace(/^@+/, '').trim();
  if (cleanHandle && /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(cleanHandle)) {
    return `https://t.me/${cleanHandle}/${telegramMessageId}`;
  }
  if (typeof telegramChatId !== 'number' || !Number.isSafeInteger(telegramChatId)) {
    return null;
  }
  const raw = String(telegramChatId);
  if (!raw.startsWith('-100') || raw.length <= 4) {
    return null;
  }
  const internalRaw = raw.slice(4);
  if (!/^\d+$/.test(internalRaw)) return null;
  const internal = String(BigInt(internalRaw));
  return `https://t.me/c/${internal}/${telegramMessageId}`;
}

export interface UpsertArticleLinkInput {
  token: string;
  postId: number;
  channelId: number;
  telegramChatId: number;
  telegramMessageId: number;
  channelUsernameSnapshot: string | null;
  title: string;
  fullBodyHtml: string;
  sourceUrl: string | null;
  mediaType: 'photo' | 'video' | null;
  mediaUrl: string | null;
  isPublicChannel: boolean;
  expiresAt?: number | null;
}

export class ArticleLinkRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  /**
   * Idempotently store or refresh the deep-link record for a published post (1:1 via UNIQUE(post_id)).
   * Never creates duplicate article records for the same post.
   */
  async upsertForPost(input: UpsertArticleLinkInput): Promise<ArticleLink> {
    const now = this.clock.now();
    const res = await this.db.run(
      `INSERT INTO article_links (
         token, post_id, channel_id, telegram_chat_id, telegram_message_id,
         channel_username_snapshot, title, full_body_html, source_url,
         media_type, media_url, is_public_channel, expires_at, is_active,
         views_count, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
       ON CONFLICT (post_id) DO UPDATE SET
         token = excluded.token,
         telegram_chat_id = excluded.telegram_chat_id,
         telegram_message_id = excluded.telegram_message_id,
         channel_username_snapshot = excluded.channel_username_snapshot,
         title = excluded.title,
         full_body_html = excluded.full_body_html,
         source_url = excluded.source_url,
         media_type = excluded.media_type,
         media_url = excluded.media_url,
         is_public_channel = excluded.is_public_channel,
         expires_at = excluded.expires_at,
         is_active = 1,
         updated_at = excluded.updated_at
       RETURNING *`,
      [
        input.token,
        input.postId,
        input.channelId,
        input.telegramChatId,
        input.telegramMessageId,
        input.channelUsernameSnapshot,
        input.title.slice(0, 240),
        input.fullBodyHtml,
        input.sourceUrl,
        input.mediaType,
        input.mediaUrl,
        input.isPublicChannel ? 1 : 0,
        input.expiresAt ?? null,
        now,
        now,
      ],
    );
    return toArticleLink(res.rows[0] as unknown as ArticleLinkRow);
  }

  async getByToken(token: string): Promise<ArticleLink | null> {
    const row = await this.db.get<ArticleLinkRow>('SELECT * FROM article_links WHERE token = ?', [
      token,
    ]);
    return row ? toArticleLink(row) : null;
  }

  async getByPostId(postId: number): Promise<ArticleLink | null> {
    const row = await this.db.get<ArticleLinkRow>('SELECT * FROM article_links WHERE post_id = ?', [
      postId,
    ]);
    return row ? toArticleLink(row) : null;
  }

  async incrementViews(id: number): Promise<void> {
    await this.db.run(
      'UPDATE article_links SET views_count = views_count + 1, updated_at = ? WHERE id = ?',
      [this.clock.now(), id],
    );
  }

  async deactivateByPostId(postId: number): Promise<void> {
    await this.db.run('UPDATE article_links SET is_active = 0, updated_at = ? WHERE post_id = ?', [
      this.clock.now(),
      postId,
    ]);
  }

  async deactivateByChannelId(channelId: number): Promise<void> {
    await this.db.run(
      'UPDATE article_links SET is_active = 0, updated_at = ? WHERE channel_id = ?',
      [this.clock.now(), channelId],
    );
  }

  async pruneExpired(): Promise<number> {
    const res = await this.db.run(
      'DELETE FROM article_links WHERE expires_at IS NOT NULL AND expires_at < ?',
      [this.clock.now()],
    );
    return res.rowsAffected;
  }
}
