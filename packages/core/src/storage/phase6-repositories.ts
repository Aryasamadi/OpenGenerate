import type { Clock, SqlDriver, SqlValue } from '../ports.js';
import { normalizePage, type PageResult } from './repositories.js';

export type PostStatus =
  | 'pending_review'
  | 'approved'
  | 'scheduled'
  | 'publishing'
  | 'published'
  | 'uncertain'
  | 'rejected'
  | 'deleted'
  | 'failed';

export type PostListFilter = 'pending' | 'scheduled' | 'published' | 'failed' | 'trash' | 'all';

export interface ChannelPost {
  id: number;
  channelId: number;
  contentItemId: number;
  status: PostStatus;
  title: string;
  bodyHtml: string;
  deepArticleHtml: string | null;
  summary: string | null;
  category: string | null;
  hashtags: string[];
  relevanceScore: number;
  isAd: boolean;
  adReason: string | null;
  mediaType: 'photo' | 'video' | null;
  mediaUrl: string | null;
  sourceUrl: string | null;
  renderedHtml: string;
  scheduledFor: number | null;
  publishedAt: number | null;
  telegramMessageId: number | null;
  publishAttempts: number;
  lastError: string | null;
  aiProviderId: number | null;
  aiModelId: string | null;
  reviewedBy: number | null;
  reviewedAt: number | null;
  previousStatus: PostStatus | null;
  createdAt: number;
  updatedAt: number;
}

interface PostRow {
  id: number;
  channel_id: number;
  content_item_id: number;
  status: PostStatus;
  title: string;
  body_html: string;
  deep_article_html: string | null;
  summary: string | null;
  category: string | null;
  hashtags: string;
  relevance_score: number;
  is_ad: number;
  ad_reason: string | null;
  media_type: 'photo' | 'video' | null;
  media_url: string | null;
  source_url: string | null;
  rendered_html: string;
  scheduled_for: number | null;
  published_at: number | null;
  telegram_message_id: number | null;
  publish_attempts: number;
  last_error: string | null;
  ai_provider_id: number | null;
  ai_model_id: string | null;
  reviewed_by: number | null;
  reviewed_at: number | null;
  previous_status: PostStatus | null;
  created_at: number;
  updated_at: number;
}

function toPost(r: PostRow): ChannelPost {
  let hashtags: string[] = [];
  try {
    const parsed = JSON.parse(r.hashtags || '[]');
    if (Array.isArray(parsed)) hashtags = parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    hashtags = [];
  }
  return {
    id: Number(r.id),
    channelId: Number(r.channel_id),
    contentItemId: Number(r.content_item_id),
    status: r.status,
    title: r.title,
    bodyHtml: r.body_html,
    deepArticleHtml: r.deep_article_html ?? null,
    summary: r.summary,
    category: r.category,
    hashtags,
    relevanceScore: Number(r.relevance_score),
    isAd: Number(r.is_ad) !== 0,
    adReason: r.ad_reason,
    mediaType: r.media_type,
    mediaUrl: r.media_url,
    sourceUrl: r.source_url,
    renderedHtml: r.rendered_html,
    scheduledFor: r.scheduled_for === null ? null : Number(r.scheduled_for),
    publishedAt: r.published_at === null ? null : Number(r.published_at),
    telegramMessageId: r.telegram_message_id === null ? null : Number(r.telegram_message_id),
    publishAttempts: Number(r.publish_attempts),
    lastError: r.last_error,
    aiProviderId: r.ai_provider_id === null ? null : Number(r.ai_provider_id),
    aiModelId: r.ai_model_id,
    reviewedBy: r.reviewed_by === null ? null : Number(r.reviewed_by),
    reviewedAt: r.reviewed_at === null ? null : Number(r.reviewed_at),
    previousStatus: r.previous_status,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

export interface CreatePostInput {
  channelId: number;
  contentItemId: number;
  status: PostStatus;
  title: string;
  bodyHtml: string;
  deepArticleHtml?: string | null;
  summary: string | null;
  category: string | null;
  hashtags: string[];
  relevanceScore: number;
  isAd: boolean;
  adReason: string | null;
  mediaType: 'photo' | 'video' | null;
  mediaUrl: string | null;
  sourceUrl: string | null;
  renderedHtml: string;
  scheduledFor: number | null;
  aiProviderId: number | null;
  aiModelId: string | null;
  lastError?: string | null;
}

export class PostRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  /** Single-statement idempotent insert (UNIQUE(channel_id, content_item_id)). */
  async createIfAbsent(input: CreatePostInput): Promise<{ created: boolean; post: ChannelPost }> {
    const now = this.clock.now();
    const res = await this.db.run(
      `INSERT INTO posts (
         channel_id, content_item_id, status, title, body_html, deep_article_html, summary, category,
         hashtags, relevance_score, is_ad, ad_reason, media_type, media_url, source_url,
         rendered_html, scheduled_for, last_error, ai_provider_id, ai_model_id,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (channel_id, content_item_id) DO NOTHING
       RETURNING *`,
      [
        input.channelId,
        input.contentItemId,
        input.status,
        input.title.slice(0, 240),
        input.bodyHtml,
        input.deepArticleHtml ?? null,
        input.summary,
        input.category,
        JSON.stringify(input.hashtags),
        input.relevanceScore,
        input.isAd ? 1 : 0,
        input.adReason,
        input.mediaType,
        input.mediaUrl,
        input.sourceUrl,
        input.renderedHtml,
        input.scheduledFor,
        input.lastError ?? null,
        input.aiProviderId,
        input.aiModelId,
        now,
        now,
      ],
    );
    if (res.rows[0]) {
      return { created: true, post: toPost(res.rows[0] as unknown as PostRow) };
    }
    const existing = await this.db.get<PostRow>(
      'SELECT * FROM posts WHERE channel_id = ? AND content_item_id = ?',
      [input.channelId, input.contentItemId],
    );
    return { created: false, post: toPost(existing!) };
  }

  async getById(id: number): Promise<ChannelPost | null> {
    const row = await this.db.get<PostRow>('SELECT * FROM posts WHERE id = ?', [id]);
    return row ? toPost(row) : null;
  }

  /** Lookup published post by Telegram channel message ID (used for Discussion Group AI Q&A). */
  async getByChannelAndTelegramMessageId(
    channelId: number,
    telegramMessageId: number,
  ): Promise<ChannelPost | null> {
    const row = await this.db.get<PostRow>(
      'SELECT * FROM posts WHERE channel_id = ? AND telegram_message_id = ? LIMIT 1',
      [channelId, telegramMessageId],
    );
    return row ? toPost(row) : null;
  }

  async listByChannel(
    channelId: number,
    filter: PostListFilter = 'pending',
    page = 1,
    pageSize = 6,
  ): Promise<PageResult<ChannelPost>> {
    const statusClause = filterToSqlClause(filter);
    const where = ` WHERE channel_id = ?${statusClause}`;
    const params: SqlValue[] = [channelId];
    const countRow = await this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM posts${where}`,
      params,
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<PostRow>(
      `SELECT * FROM posts${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      [channelId, pageSize, norm.offset],
    );
    return {
      items: rows.map(toPost),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  /** Recent non-deleted/non-rejected posts for semantic deduplication, diversity & media dedupe. */
  async listRecentByChannel(channelId: number, limit = 40): Promise<ChannelPost[]> {
    const rows = await this.db.all<PostRow>(
      `SELECT * FROM posts
        WHERE channel_id = ?
          AND status IN ('published', 'scheduled', 'approved', 'publishing', 'pending_review')
        ORDER BY COALESCE(published_at, created_at) DESC, id DESC
        LIMIT ?`,
      [channelId, limit],
    );
    return rows.map(toPost);
  }

  async listDueForPublish(limit = 20): Promise<ChannelPost[]> {
    const now = this.clock.now();
    const rows = await this.db.all<PostRow>(
      `SELECT p.* FROM posts p
       INNER JOIN channels c ON c.id = p.channel_id
       WHERE p.status = 'scheduled'
         AND p.scheduled_for IS NOT NULL
         AND p.scheduled_for <= ?
         AND c.status = 'active'
         AND c.bot_can_post = 1
       ORDER BY p.scheduled_for ASC, p.id ASC
       LIMIT ?`,
      [now, limit],
    );
    return rows.map(toPost);
  }

  /**
   * Single-statement atomic claim before invoking Telegram send API.
   * Prevents duplicate channel publications under concurrent workers without DB transactions.
   */
  async claimForPublish(id: number, allowUncertain = false): Promise<ChannelPost | null> {
    const now = this.clock.now();
    const statuses = allowUncertain
      ? "('scheduled', 'approved', 'pending_review', 'failed', 'uncertain')"
      : "('scheduled', 'approved', 'pending_review', 'failed')";
    const res = await this.db.run(
      `UPDATE posts
          SET status = 'publishing',
              publish_attempts = publish_attempts + 1,
              updated_at = ?
        WHERE id = ? AND status IN ${statuses}
        RETURNING *`,
      [now, id],
    );
    return res.rows[0] ? toPost(res.rows[0] as unknown as PostRow) : null;
  }

  async markPublished(id: number, telegramMessageId: number): Promise<ChannelPost | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE posts
          SET status = 'published',
              telegram_message_id = ?,
              published_at = ?,
              last_error = NULL,
              updated_at = ?
        WHERE id = ?
        RETURNING *`,
      [telegramMessageId, now, now, id],
    );
    return res.rows[0] ? toPost(res.rows[0] as unknown as PostRow) : null;
  }

  async markRescheduled(
    id: number,
    scheduledFor: number,
    lastError: string | null = null,
  ): Promise<ChannelPost | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE posts
          SET status = 'scheduled',
              scheduled_for = ?,
              last_error = ?,
              updated_at = ?
        WHERE id = ?
        RETURNING *`,
      [scheduledFor, lastError ? lastError.slice(0, 400) : null, now, id],
    );
    return res.rows[0] ? toPost(res.rows[0] as unknown as PostRow) : null;
  }

  async markFailed(id: number, errorMessage: string): Promise<ChannelPost | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE posts
          SET status = 'failed',
              last_error = ?,
              updated_at = ?
        WHERE id = ?
        RETURNING *`,
      [errorMessage.slice(0, 400), now, id],
    );
    return res.rows[0] ? toPost(res.rows[0] as unknown as PostRow) : null;
  }

  async markUncertain(id: number, errorMessage: string): Promise<ChannelPost | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE posts
          SET status = 'uncertain',
              last_error = ?,
              updated_at = ?
        WHERE id = ?
        RETURNING *`,
      [errorMessage.slice(0, 400), now, id],
    );
    return res.rows[0] ? toPost(res.rows[0] as unknown as PostRow) : null;
  }

  async approveAndSchedule(
    id: number,
    scheduledFor: number,
    reviewerId: number,
  ): Promise<ChannelPost | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE posts
          SET status = 'scheduled',
              scheduled_for = ?,
              reviewed_by = ?,
              reviewed_at = ?,
              last_error = NULL,
              updated_at = ?
        WHERE id = ?
        RETURNING *`,
      [scheduledFor, reviewerId, now, now, id],
    );
    return res.rows[0] ? toPost(res.rows[0] as unknown as PostRow) : null;
  }

  async updateContent(
    id: number,
    patch: {
      bodyHtml: string;
      renderedHtml: string;
      mediaType: 'photo' | 'video' | null;
      mediaUrl: string | null;
      hashtags: string[];
    },
  ): Promise<ChannelPost | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE posts
          SET body_html = ?,
              rendered_html = ?,
              media_type = ?,
              media_url = ?,
              hashtags = ?,
              updated_at = ?
        WHERE id = ?
        RETURNING *`,
      [
        patch.bodyHtml,
        patch.renderedHtml,
        patch.mediaType,
        patch.mediaUrl,
        JSON.stringify(patch.hashtags),
        now,
        id,
      ],
    );
    return res.rows[0] ? toPost(res.rows[0] as unknown as PostRow) : null;
  }

  async reject(id: number, reviewerId: number, reason?: string): Promise<ChannelPost | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE posts
          SET status = 'rejected',
              reviewed_by = ?,
              reviewed_at = ?,
              last_error = ?,
              updated_at = ?
        WHERE id = ?
        RETURNING *`,
      [reviewerId, now, reason ? reason.slice(0, 300) : null, now, id],
    );
    return res.rows[0] ? toPost(res.rows[0] as unknown as PostRow) : null;
  }

  async softDelete(id: number): Promise<ChannelPost | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE posts
          SET previous_status = CASE WHEN status <> 'deleted' THEN status ELSE previous_status END,
              status = 'deleted',
              updated_at = ?
        WHERE id = ?
        RETURNING *`,
      [now, id],
    );
    return res.rows[0] ? toPost(res.rows[0] as unknown as PostRow) : null;
  }

  async recoverToReview(id: number): Promise<ChannelPost | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE posts
          SET status = 'pending_review',
              last_error = NULL,
              updated_at = ?
        WHERE id = ? AND status IN ('deleted', 'rejected', 'failed')
        RETURNING *`,
      [now, id],
    );
    return res.rows[0] ? toPost(res.rows[0] as unknown as PostRow) : null;
  }

  async countByChannel(channelId: number): Promise<Record<PostListFilter, number>> {
    const rows = await this.db.all<{ status: PostStatus; n: number }>(
      'SELECT status, COUNT(*) AS n FROM posts WHERE channel_id = ? GROUP BY status',
      [channelId],
    );
    const out: Record<PostListFilter, number> = {
      pending: 0,
      scheduled: 0,
      published: 0,
      failed: 0,
      trash: 0,
      all: 0,
    };
    for (const r of rows) {
      const n = Number(r.n);
      out.all += n;
      if (r.status === 'pending_review') out.pending += n;
      else if (r.status === 'approved' || r.status === 'scheduled' || r.status === 'publishing') {
        out.scheduled += n;
      } else if (r.status === 'published') out.published += n;
      else if (r.status === 'failed' || r.status === 'uncertain') out.failed += n;
      else if (r.status === 'rejected' || r.status === 'deleted') out.trash += n;
    }
    return out;
  }
}

function filterToSqlClause(filter: PostListFilter): string {
  switch (filter) {
    case 'pending':
      return " AND status = 'pending_review'";
    case 'scheduled':
      return " AND status IN ('approved', 'scheduled', 'publishing')";
    case 'published':
      return " AND status = 'published'";
    case 'failed':
      return " AND status IN ('failed', 'uncertain')";
    case 'trash':
      return " AND status IN ('rejected', 'deleted')";
    default:
      return '';
  }
}
