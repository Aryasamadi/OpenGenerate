import {
  type MediaAttachment,
  normalizeSourceConfig,
  type SourceConfig,
  type SourceKind,
} from '../ingestion/types.js';
import type { Clock, SqlDriver, SqlValue } from '../ports.js';
import { normalizePage, type PageResult } from './repositories.js';

// ---------------------------------------------------------------------------
// Content Sources
// ---------------------------------------------------------------------------

export interface ContentSource {
  id: number;
  channelId: number;
  name: string;
  kind: SourceKind;
  url: string;
  config: SourceConfig;
  /** Whether encrypted credentials are stored (plaintext is never exposed in DTOs). */
  hasCredentials: boolean;
  isActive: boolean;
  pollIntervalSec: number;
  etag: string | null;
  lastModified: string | null;
  lastPolledAt: number | null;
  nextPollAt: number;
  consecutiveErrors: number;
  lastError: string | null;
  lastItemCount: number;
  totalItemsDiscovered: number;
  createdAt: number;
  updatedAt: number;
}

export interface ContentSourceWithSecret extends ContentSource {
  credentialsEnc: string | null;
}

interface SourceRow {
  id: number;
  channel_id: number;
  name: string;
  kind: SourceKind;
  url: string;
  config: string;
  credentials_enc: string | null;
  is_active: number;
  poll_interval_sec: number;
  etag: string | null;
  last_modified: string | null;
  last_polled_at: number | null;
  next_poll_at: number;
  consecutive_errors: number;
  last_error: string | null;
  last_item_count: number;
  total_items_discovered: number;
  created_at: number;
  updated_at: number;
}

function toSourceWithSecret(r: SourceRow): ContentSourceWithSecret {
  let parsedCfg: unknown = {};
  try {
    parsedCfg = JSON.parse(r.config || '{}');
  } catch {
    parsedCfg = {};
  }
  return {
    id: Number(r.id),
    channelId: Number(r.channel_id),
    name: r.name,
    kind: r.kind,
    url: r.url,
    config: normalizeSourceConfig(parsedCfg),
    hasCredentials: Boolean(r.credentials_enc),
    credentialsEnc: r.credentials_enc,
    isActive: Number(r.is_active) !== 0,
    pollIntervalSec: Number(r.poll_interval_sec),
    etag: r.etag,
    lastModified: r.last_modified,
    lastPolledAt: r.last_polled_at === null ? null : Number(r.last_polled_at),
    nextPollAt: Number(r.next_poll_at),
    consecutiveErrors: Number(r.consecutive_errors),
    lastError: r.last_error,
    lastItemCount: Number(r.last_item_count),
    totalItemsDiscovered: Number(r.total_items_discovered),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

export function stripSourceSecret(s: ContentSourceWithSecret): ContentSource {
  const { credentialsEnc: _ignored, ...pub } = s;
  return pub;
}

export class SourceRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async create(input: {
    channelId: number;
    name: string;
    kind: SourceKind;
    url: string;
    config?: Partial<SourceConfig>;
    credentialsEnc?: string | null;
    pollIntervalSec?: number;
  }): Promise<ContentSource> {
    const now = this.clock.now();
    const cfg = normalizeSourceConfig(input.config ?? {});
    const pollInterval = input.pollIntervalSec ?? 900;
    const res = await this.db.run(
      `INSERT INTO sources (
         channel_id, name, kind, url, config, credentials_enc, is_active,
         poll_interval_sec, next_poll_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
       RETURNING *`,
      [
        input.channelId,
        input.name,
        input.kind,
        input.url,
        JSON.stringify(cfg),
        input.credentialsEnc ?? null,
        pollInterval,
        now,
        now,
        now,
      ],
    );
    return stripSourceSecret(toSourceWithSecret(res.rows[0] as unknown as SourceRow));
  }

  async getById(id: number): Promise<ContentSource | null> {
    const row = await this.db.get<SourceRow>('SELECT * FROM sources WHERE id = ?', [id]);
    return row ? stripSourceSecret(toSourceWithSecret(row)) : null;
  }

  async getByIdWithSecret(id: number): Promise<ContentSourceWithSecret | null> {
    const row = await this.db.get<SourceRow>('SELECT * FROM sources WHERE id = ?', [id]);
    return row ? toSourceWithSecret(row) : null;
  }

  async countByChannel(channelId: number): Promise<number> {
    const row = await this.db.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM sources WHERE channel_id = ?',
      [channelId],
    );
    return Number(row?.n ?? 0);
  }

  async listByChannel(
    channelId: number,
    page = 1,
    pageSize = 6,
  ): Promise<PageResult<ContentSource>> {
    const countRow = await this.db.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM sources WHERE channel_id = ?',
      [channelId],
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<SourceRow>(
      'SELECT * FROM sources WHERE channel_id = ? ORDER BY id DESC LIMIT ? OFFSET ?',
      [channelId, pageSize, norm.offset],
    );
    return {
      items: rows.map((r) => stripSourceSecret(toSourceWithSecret(r))),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  /** Return active sources belonging to active channels whose next_poll_at <= now. */
  async listDueSources(limit = 20): Promise<ContentSource[]> {
    const now = this.clock.now();
    const rows = await this.db.all<SourceRow>(
      `SELECT s.* FROM sources s
       INNER JOIN channels c ON c.id = s.channel_id
       WHERE s.is_active = 1
         AND c.status = 'active'
         AND s.next_poll_at <= ?
       ORDER BY s.next_poll_at ASC, s.id ASC
       LIMIT ?`,
      [now, limit],
    );
    return rows.map((r) => stripSourceSecret(toSourceWithSecret(r)));
  }

  async update(
    id: number,
    patch: Partial<{
      name: string;
      url: string;
      config: SourceConfig;
      isActive: boolean;
      pollIntervalSec: number;
      nextPollAt: number;
    }>,
  ): Promise<ContentSource | null> {
    const sets: string[] = [];
    const params: SqlValue[] = [];
    const add = (col: string, val: SqlValue) => {
      sets.push(`${col} = ?`);
      params.push(val);
    };
    if (patch.name !== undefined) add('name', patch.name);
    if (patch.url !== undefined) add('url', patch.url);
    if (patch.config !== undefined) add('config', JSON.stringify(patch.config));
    if (patch.isActive !== undefined) add('is_active', patch.isActive ? 1 : 0);
    if (patch.pollIntervalSec !== undefined) add('poll_interval_sec', patch.pollIntervalSec);
    if (patch.nextPollAt !== undefined) add('next_poll_at', patch.nextPollAt);
    if (sets.length === 0) return this.getById(id);

    add('updated_at', this.clock.now());
    params.push(id);
    const res = await this.db.run(
      `UPDATE sources SET ${sets.join(', ')} WHERE id = ? RETURNING *`,
      params,
    );
    return res.rows[0]
      ? stripSourceSecret(toSourceWithSecret(res.rows[0] as unknown as SourceRow))
      : null;
  }

  async setCredentialsEnc(
    id: number,
    credentialsEnc: string | null,
  ): Promise<ContentSource | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      'UPDATE sources SET credentials_enc = ?, updated_at = ? WHERE id = ? RETURNING *',
      [credentialsEnc, now, id],
    );
    return res.rows[0]
      ? stripSourceSecret(toSourceWithSecret(res.rows[0] as unknown as SourceRow))
      : null;
  }

  async recordPollSuccess(
    id: number,
    data: {
      etag: string | null;
      lastModified: string | null;
      newItemsCount: number;
      nextPollAt: number;
    },
  ): Promise<ContentSource | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE sources
          SET etag = ?,
              last_modified = ?,
              last_polled_at = ?,
              next_poll_at = ?,
              consecutive_errors = 0,
              last_error = NULL,
              last_item_count = ?,
              total_items_discovered = total_items_discovered + ?,
              updated_at = ?
        WHERE id = ?
        RETURNING *`,
      [
        data.etag,
        data.lastModified,
        now,
        data.nextPollAt,
        data.newItemsCount,
        data.newItemsCount,
        now,
        id,
      ],
    );
    return res.rows[0]
      ? stripSourceSecret(toSourceWithSecret(res.rows[0] as unknown as SourceRow))
      : null;
  }

  async recordPollFailure(
    id: number,
    errorMessage: string,
    nextPollAt: number,
  ): Promise<ContentSource | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE sources
          SET last_polled_at = ?,
              next_poll_at = ?,
              consecutive_errors = consecutive_errors + 1,
              last_error = ?,
              updated_at = ?
        WHERE id = ?
        RETURNING *`,
      [now, nextPollAt, errorMessage.slice(0, 400), now, id],
    );
    return res.rows[0]
      ? stripSourceSecret(toSourceWithSecret(res.rows[0] as unknown as SourceRow))
      : null;
  }

  async delete(id: number): Promise<boolean> {
    const res = await this.db.run('DELETE FROM sources WHERE id = ?', [id]);
    return res.rowsAffected > 0;
  }

  async countStats(): Promise<{ total: number; active: number; failing: number }> {
    const row = await this.db.get<{ total: number; active: number; failing: number }>(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0) AS active,
              COALESCE(SUM(CASE WHEN consecutive_errors > 0 THEN 1 ELSE 0 END), 0) AS failing
         FROM sources`,
    );
    return {
      total: Number(row?.total ?? 0),
      active: Number(row?.active ?? 0),
      failing: Number(row?.failing ?? 0),
    };
  }
}

// ---------------------------------------------------------------------------
// Discovered Content Items (Atomic Single-Statement Deduplication)
// ---------------------------------------------------------------------------

export type ContentItemStatus =
  | 'discovered'
  | 'processing'
  | 'pending_review'
  | 'scheduled'
  | 'published'
  | 'rejected'
  | 'failed'
  | 'duplicate';

export interface ContentItem {
  id: number;
  channelId: number;
  sourceId: number;
  externalId: string | null;
  canonicalUrl: string | null;
  dedupeHash: string;
  contentHash: string | null;
  status: ContentItemStatus;
  title: string;
  bodyText: string;
  summary: string | null;
  author: string | null;
  publishedAt: number | null;
  media: MediaAttachment[];
  tags: string[];
  discoveredAt: number;
  updatedAt: number;
}

interface ContentItemRow {
  id: number;
  channel_id: number;
  source_id: number;
  external_id: string | null;
  canonical_url: string | null;
  dedupe_hash: string;
  content_hash: string | null;
  status: ContentItemStatus;
  title: string;
  body_text: string;
  summary: string | null;
  author: string | null;
  published_at: number | null;
  media_urls: string;
  raw_meta: string;
  discovered_at: number;
  updated_at: number;
}

function toContentItem(r: ContentItemRow): ContentItem {
  let media: MediaAttachment[] = [];
  let tags: string[] = [];
  try {
    const parsedMedia = JSON.parse(r.media_urls || '[]');
    if (Array.isArray(parsedMedia)) media = parsedMedia as MediaAttachment[];
  } catch {
    media = [];
  }
  try {
    const parsedMeta = JSON.parse(r.raw_meta || '{}') as { tags?: unknown };
    if (Array.isArray(parsedMeta.tags)) {
      tags = parsedMeta.tags.filter((x): x is string => typeof x === 'string');
    }
  } catch {
    tags = [];
  }
  return {
    id: Number(r.id),
    channelId: Number(r.channel_id),
    sourceId: Number(r.source_id),
    externalId: r.external_id,
    canonicalUrl: r.canonical_url,
    dedupeHash: r.dedupe_hash,
    contentHash: r.content_hash,
    status: r.status,
    title: r.title,
    bodyText: r.body_text,
    summary: r.summary,
    author: r.author,
    publishedAt: r.published_at === null ? null : Number(r.published_at),
    media,
    tags,
    discoveredAt: Number(r.discovered_at),
    updatedAt: Number(r.updated_at),
  };
}

export interface InsertContentItemInput {
  channelId: number;
  sourceId: number;
  externalId: string | null;
  canonicalUrl: string | null;
  dedupeHash: string;
  contentHash: string | null;
  status?: ContentItemStatus;
  title: string;
  bodyText: string;
  summary: string | null;
  author: string | null;
  publishedAt: number | null;
  media: MediaAttachment[];
  tags: string[];
}

export class ContentItemRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  /**
   * Atomically insert a discovered item if its `(channel_id, dedupe_hash)` is unseen.
   * Uses a single-statement `ON CONFLICT DO NOTHING RETURNING *` — race-free without transactions.
   */
  async insertIfNew(
    input: InsertContentItemInput,
  ): Promise<{ inserted: boolean; item: ContentItem | null }> {
    const now = this.clock.now();
    const res = await this.db.run(
      `INSERT INTO content_items (
         channel_id, source_id, external_id, canonical_url, dedupe_hash, content_hash,
         status, title, body_text, summary, author, published_at, media_urls, raw_meta,
         discovered_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (channel_id, dedupe_hash) DO NOTHING
       RETURNING *`,
      [
        input.channelId,
        input.sourceId,
        input.externalId,
        input.canonicalUrl,
        input.dedupeHash,
        input.contentHash,
        input.status ?? 'discovered',
        input.title.slice(0, 300),
        input.bodyText.slice(0, 50_000),
        input.summary ? input.summary.slice(0, 1000) : null,
        input.author ? input.author.slice(0, 150) : null,
        input.publishedAt,
        JSON.stringify(input.media.slice(0, 10)),
        JSON.stringify({ tags: input.tags.slice(0, 15) }),
        now,
        now,
      ],
    );
    if (res.rows.length === 0) return { inserted: false, item: null };
    return { inserted: true, item: toContentItem(res.rows[0] as unknown as ContentItemRow) };
  }

  async existsByDedupeHash(channelId: number, dedupeHash: string): Promise<boolean> {
    const row = await this.db.get<{ id: number }>(
      'SELECT id FROM content_items WHERE channel_id = ? AND dedupe_hash = ? LIMIT 1',
      [channelId, dedupeHash],
    );
    return row !== null;
  }

  /** Detect cross-source syndicated duplicates within the same channel using normalized content fingerprint. */
  async existsByContentHash(channelId: number, contentHash: string): Promise<boolean> {
    const row = await this.db.get<{ id: number }>(
      'SELECT id FROM content_items WHERE channel_id = ? AND content_hash = ? LIMIT 1',
      [channelId, contentHash],
    );
    return row !== null;
  }

  async getById(id: number): Promise<ContentItem | null> {
    const row = await this.db.get<ContentItemRow>('SELECT * FROM content_items WHERE id = ?', [id]);
    return row ? toContentItem(row) : null;
  }

  /** Atomically transition a discovered item into processing (prevents duplicate AI spend under concurrency). */
  async claimForProcessing(id: number): Promise<ContentItem | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE content_items
          SET status = 'processing', updated_at = ?
        WHERE id = ? AND status = 'discovered'
        RETURNING *`,
      [now, id],
    );
    return res.rows[0] ? toContentItem(res.rows[0] as unknown as ContentItemRow) : null;
  }

  async setStatus(id: number, status: ContentItemStatus): Promise<void> {
    await this.db.run('UPDATE content_items SET status = ?, updated_at = ? WHERE id = ?', [
      status,
      this.clock.now(),
      id,
    ]);
  }

  async listPendingForProcessing(limit = 20): Promise<ContentItem[]> {
    const rows = await this.db.all<ContentItemRow>(
      `SELECT ci.* FROM content_items ci
       INNER JOIN channels c ON c.id = ci.channel_id
       WHERE ci.status = 'discovered'
         AND c.status = 'active'
       ORDER BY COALESCE(ci.published_at, ci.discovered_at) DESC, ci.id DESC
       LIMIT ?`,
      [limit],
    );
    return rows.map(toContentItem);
  }

  async listPendingByChannel(channelId: number, limit = 10): Promise<ContentItem[]> {
    const rows = await this.db.all<ContentItemRow>(
      `SELECT * FROM content_items
        WHERE channel_id = ? AND status = 'discovered'
        ORDER BY COALESCE(published_at, discovered_at) DESC, id DESC
        LIMIT ?`,
      [channelId, limit],
    );
    return rows.map(toContentItem);
  }

  /** Return recent non-duplicate items for semantic cross-source deduplication. */
  async listRecentByChannel(
    channelId: number,
    sinceSeconds = 14 * 86_400,
    limit = 80,
  ): Promise<ContentItem[]> {
    const cutoff = this.clock.now() - sinceSeconds;
    const rows = await this.db.all<ContentItemRow>(
      `SELECT * FROM content_items
        WHERE channel_id = ?
          AND status <> 'duplicate'
          AND discovered_at >= ?
        ORDER BY discovered_at DESC, id DESC
        LIMIT ?`,
      [channelId, cutoff, limit],
    );
    return rows.map(toContentItem);
  }

  /** Recover items orphaned in `processing` state after a crashed serverless/worker run. */
  async resetStuckProcessing(olderThanSeconds = 600): Promise<number> {
    const now = this.clock.now();
    const cutoff = now - olderThanSeconds;
    const recentCutoff = now - 48 * 3600;
    const res = await this.db.run(
      `UPDATE content_items
          SET status = CASE WHEN discovered_at >= ? THEN 'discovered' ELSE 'failed' END,
              updated_at = ?
        WHERE status = 'processing' AND updated_at < ?`,
      [recentCutoff, now, cutoff],
    );
    return res.rowsAffected;
  }

  async getLatestByChannel(channelId: number): Promise<ContentItem | null> {
    const row = await this.db.get<ContentItemRow>(
      `SELECT * FROM content_items
        WHERE channel_id = ? AND status <> 'duplicate'
        ORDER BY discovered_at DESC, id DESC
        LIMIT 1`,
      [channelId],
    );
    return row ? toContentItem(row) : null;
  }

  async listByChannel(
    channelId: number,
    status: 'all' | ContentItemStatus = 'all',
    page = 1,
    pageSize = 6,
  ): Promise<PageResult<ContentItem>> {
    const where =
      status === 'all'
        ? " WHERE channel_id = ? AND status <> 'duplicate'"
        : ' WHERE channel_id = ? AND status = ?';
    const params: SqlValue[] = status === 'all' ? [channelId] : [channelId, status];
    const countRow = await this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM content_items${where}`,
      params,
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<ContentItemRow>(
      `SELECT * FROM content_items${where} ORDER BY discovered_at DESC, id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, norm.offset],
    );
    return {
      items: rows.map(toContentItem),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  async listBySource(sourceId: number, page = 1, pageSize = 6): Promise<PageResult<ContentItem>> {
    const countRow = await this.db.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM content_items WHERE source_id = ?',
      [sourceId],
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<ContentItemRow>(
      'SELECT * FROM content_items WHERE source_id = ? ORDER BY discovered_at DESC, id DESC LIMIT ? OFFSET ?',
      [sourceId, pageSize, norm.offset],
    );
    return {
      items: rows.map(toContentItem),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  /** Re-queue recent failed items (e.g. after fixing a broken AI provider) so they can be processed. */
  async requeueRecentFailedForChannel(
    channelId: number,
    withinSeconds = 48 * 3600,
    limit = 10,
  ): Promise<number> {
    const now = this.clock.now();
    const cutoff = now - withinSeconds;
    const res = await this.db.run(
      `UPDATE content_items
          SET status = 'discovered'
        WHERE id IN (
              SELECT id FROM content_items
               WHERE channel_id = ?
                 AND status = 'failed'
                 AND discovered_at >= ?
               ORDER BY COALESCE(published_at, discovered_at) DESC, id DESC
               LIMIT ?)`,
      [channelId, cutoff, limit],
    );
    return res.rowsAffected;
  }

  async pruneStale(olderThanSeconds = 30 * 86_400, limit = 500): Promise<number> {
    const cutoff = this.clock.now() - olderThanSeconds;
    const res = await this.db.run(
      `DELETE FROM content_items WHERE id IN (
         SELECT id FROM content_items
          WHERE status IN ('duplicate', 'rejected') AND discovered_at < ?
          ORDER BY id LIMIT ?)`,
      [cutoff, limit],
    );
    return res.rowsAffected;
  }
}
