import {
  computeContentHash,
  computeDedupeHash,
  fetchAndExtractSource,
  safeCanonicalizeUrl,
} from '../ingestion/fetcher.js';
import { findDuplicateStory, type StoryComparable } from '../ingestion/similarity.js';
import {
  type ExtractedItem,
  type MediaAttachment,
  normalizeSourceConfig,
  type SourceConfig,
  type SourceCredentials,
  type SourceKind,
} from '../ingestion/types.js';
import { assertPublicHttpUrl } from '../ingestion/url-guard.js';
import type { JobQueue } from '../jobs/queue.js';
import type { Clock, HttpFetch, Logger } from '../ports.js';
import type { SecretBox } from '../security/crypto.js';
import type { Channel, ChannelRepository } from '../storage/phase3-repositories.js';
import type {
  ContentItem,
  ContentItemRepository,
  ContentItemStatus,
  ContentSource,
  SourceRepository,
} from '../storage/phase4-repositories.js';
import type { AuditRepository, PageResult, UserRepository } from '../storage/repositories.js';
import { DomainError } from './errors.js';
import type { PlanService } from './plans.js';
import type { PlatformSettingsService } from './platform-settings.js';

const MIN_POLL_INTERVAL_SEC = 300; // 5 minutes
const MAX_POLL_INTERVAL_SEC = 86_400; // 24 hours
const MAX_BACKOFF_SEC = 6 * 3600; // 6 hours
const VALID_KINDS = new Set<SourceKind>(['rss', 'api', 'sitemap', 'html']);

export interface CreateSourceInput {
  name?: string;
  kind: SourceKind;
  url: string;
  pollIntervalSec?: number;
  config?: Partial<SourceConfig>;
  credentials?: SourceCredentials | null;
}

export interface SourceTestSample {
  title: string;
  url: string | null;
  bodyPreview: string;
  fullBodyText?: string;
  media?: MediaAttachment[];
  mediaCount: number;
  publishedAt: number | null;
  isDuplicate: boolean;
}

export interface SourceTestResult {
  source: ContentSource;
  httpStatus: number;
  elapsedMs: number;
  foundCount: number;
  newCount: number;
  duplicateCount: number;
  warnings: string[];
  samples: SourceTestSample[];
}

export interface SourcePollResult {
  status: 'ok' | 'not_modified' | 'skipped' | 'error';
  sourceId: number;
  reason?: string;
  error?: string;
  foundCount: number;
  insertedCount: number;
  duplicateCount: number;
  elapsedMs: number;
}

function sourceAad(channelId: number): string {
  return `channel:${channelId}`;
}

function deriveSourceName(kind: SourceKind, host: string, path: string): string {
  const cleanHost = host.replace(/^www\./, '');
  const seg = path.split('/').filter(Boolean).slice(0, 1).join('');
  const base = seg ? `${cleanHost}/${seg}` : cleanHost;
  return `${base} (${kind.toUpperCase()})`.slice(0, 80);
}

function validateRegexPattern(pattern: string | null | undefined): void {
  if (!pattern) return;
  if (pattern.length > 200) {
    throw new DomainError('VALIDATION', 'Link regex pattern cannot exceed 200 characters.');
  }
  try {
    new RegExp(pattern, 'i');
  } catch (err) {
    throw new DomainError(
      'VALIDATION',
      `Invalid link regex pattern: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function validateCredentials(creds: SourceCredentials): SourceCredentials {
  switch (creds.authType) {
    case 'none':
      return { authType: 'none' };
    case 'bearer': {
      const token = creds.token?.trim();
      if (!token) throw new DomainError('VALIDATION', 'Bearer token cannot be empty.');
      return { authType: 'bearer', token };
    }
    case 'api_key_header': {
      const headerName = (creds.headerName ?? 'X-API-Key').trim();
      const token = creds.token?.trim();
      if (!/^[A-Za-z0-9-]+$/.test(headerName)) {
        throw new DomainError(
          'VALIDATION',
          'API key header name must contain only letters, digits, and hyphens.',
        );
      }
      if (!token) throw new DomainError('VALIDATION', 'API key value cannot be empty.');
      return { authType: 'api_key_header', headerName, token };
    }
    case 'basic': {
      const username = creds.username?.trim() ?? '';
      const password = creds.password ?? '';
      if (!username && !password) {
        throw new DomainError('VALIDATION', 'Basic auth requires a username or password.');
      }
      return { authType: 'basic', username, password };
    }
    case 'custom_headers': {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(creds.customHeaders ?? {})) {
        const key = k.trim();
        const val = v.replace(/[\r\n]+/g, ' ').trim();
        if (!/^[A-Za-z0-9-]+$/.test(key) || !val) continue;
        out[key] = val;
      }
      if (Object.keys(out).length === 0) {
        throw new DomainError('VALIDATION', 'Provide at least one valid custom header.');
      }
      return { authType: 'custom_headers', customHeaders: out };
    }
    default:
      throw new DomainError('VALIDATION', 'Unsupported credential auth type.');
  }
}

export class SourceService {
  constructor(
    private readonly sources: SourceRepository,
    private readonly items: ContentItemRepository,
    private readonly channels: ChannelRepository,
    private readonly users: UserRepository,
    private readonly audit: AuditRepository,
    private readonly jobs: JobQueue,
    private readonly httpFetch: HttpFetch,
    private readonly clock: Clock,
    private readonly logger: Logger,
    private readonly plans: PlanService,
    private readonly platformSettings: PlatformSettingsService,
    private readonly secretBox?: SecretBox,
    private readonly allowPrivateUrls = false,
  ) {}

  // ---------------------------------------------------------------------------
  // CRUD & Encrypted Credentials Management
  // ---------------------------------------------------------------------------

  async createSource(
    actorId: number,
    channelId: number,
    input: CreateSourceInput,
  ): Promise<ContentSource> {
    const channel = await this.assertChannelAccess(actorId, channelId);
    if (channel.status === 'archived') {
      throw new DomainError('CONFLICT', 'Cannot add sources to an archived channel.');
    }

    if (!VALID_KINDS.has(input.kind)) {
      throw new DomainError('VALIDATION', 'Source kind must be rss, api, sitemap, or html.');
    }

    // Enforce channel owner's subscription plan source quota
    const [ent, currentCount] = await Promise.all([
      this.plans.getUserEntitlements(channel.ownerUserId),
      this.sources.countByChannel(channel.id),
    ]);
    if (!ent.hasActivePlan || currentCount >= ent.plan.maxSourcesPerChannel) {
      throw new DomainError(
        'LIMIT_EXCEEDED',
        ent.hasActivePlan
          ? `Plan "${ent.plan.nameEn}" allows up to ${ent.plan.maxSourcesPerChannel} source(s) per channel. Upgrade your plan or delete an unused source first.`
          : 'You do not have an active subscription plan. Send /subscribe to view available plans.',
        {
          limitKind: 'sources',
          used: currentCount,
          limit: ent.hasActivePlan ? ent.plan.maxSourcesPerChannel : 0,
          planName: ent.plan.nameEn,
          hasActivePlan: ent.hasActivePlan,
        },
      );
    }

    const parsedUrl = assertPublicHttpUrl(input.url, { allowPrivate: this.allowPrivateUrls });
    const pollIntervalSec = input.pollIntervalSec ?? 900;
    if (
      !Number.isInteger(pollIntervalSec) ||
      pollIntervalSec < MIN_POLL_INTERVAL_SEC ||
      pollIntervalSec > MAX_POLL_INTERVAL_SEC
    ) {
      throw new DomainError(
        'VALIDATION',
        `Poll interval must be between ${MIN_POLL_INTERVAL_SEC} and ${MAX_POLL_INTERVAL_SEC} seconds.`,
      );
    }

    const normalizedCfg = normalizeSourceConfig(input.config ?? {});
    validateRegexPattern(normalizedCfg.linkPattern);

    let credentialsEnc: string | null = null;
    if (input.credentials && input.credentials.authType !== 'none') {
      credentialsEnc = await this.encryptCredentials(
        channel.id,
        validateCredentials(input.credentials),
      );
    }

    const name =
      input.name?.trim().slice(0, 80) ||
      deriveSourceName(input.kind, parsedUrl.host, parsedUrl.path);

    const created = await this.sources.create({
      channelId: channel.id,
      name,
      kind: input.kind,
      url: parsedUrl.href,
      config: normalizedCfg,
      credentialsEnc,
      pollIntervalSec,
    });

    await this.audit.record({
      actorId,
      action: 'source.created',
      targetType: 'source',
      targetId: String(created.id),
      details: {
        channelId: channel.id,
        kind: created.kind,
        url: created.url,
        hasCredentials: created.hasCredentials,
      },
    });

    return created;
  }

  async listChannelSources(
    actorId: number,
    channelId: number,
    page = 1,
    pageSize = 6,
  ): Promise<{ page: PageResult<ContentSource>; limit: number }> {
    const channel = await this.assertChannelAccess(actorId, channelId);
    const [list, ent] = await Promise.all([
      this.sources.listByChannel(channel.id, page, pageSize),
      this.plans.getUserEntitlements(channel.ownerUserId),
    ]);
    return { page: list, limit: ent.plan.maxSourcesPerChannel };
  }

  async getSourceForActor(
    actorId: number,
    sourceId: number,
  ): Promise<{ source: ContentSource; channel: Channel }> {
    const source = await this.sources.getById(sourceId);
    if (!source) throw new DomainError('NOT_FOUND', `Source #${sourceId} not found.`);
    const channel = await this.assertChannelAccess(actorId, source.channelId);
    return { source, channel };
  }

  async updateSource(
    actorId: number,
    sourceId: number,
    patch: Partial<{
      name: string;
      url: string;
      isActive: boolean;
      pollIntervalSec: number;
      config: Partial<SourceConfig>;
    }>,
  ): Promise<ContentSource> {
    const { source } = await this.getSourceForActor(actorId, sourceId);

    let nextUrl: string | undefined;
    if (patch.url !== undefined) {
      nextUrl = assertPublicHttpUrl(patch.url, { allowPrivate: this.allowPrivateUrls }).href;
    }

    let nextName: string | undefined;
    if (patch.name !== undefined) {
      const trimmed = patch.name.trim();
      if (!trimmed || trimmed.length > 80) {
        throw new DomainError('VALIDATION', 'Source name must be between 1 and 80 characters.');
      }
      nextName = trimmed;
    }

    if (patch.pollIntervalSec !== undefined) {
      if (
        !Number.isInteger(patch.pollIntervalSec) ||
        patch.pollIntervalSec < MIN_POLL_INTERVAL_SEC ||
        patch.pollIntervalSec > MAX_POLL_INTERVAL_SEC
      ) {
        throw new DomainError(
          'VALIDATION',
          `Poll interval must be between ${MIN_POLL_INTERVAL_SEC} and ${MAX_POLL_INTERVAL_SEC} seconds.`,
        );
      }
    }

    let nextConfig: SourceConfig | undefined;
    if (patch.config !== undefined) {
      nextConfig = normalizeSourceConfig({ ...source.config, ...patch.config });
      validateRegexPattern(nextConfig.linkPattern);
    }

    const updated = (await this.sources.update(source.id, {
      name: nextName,
      url: nextUrl,
      isActive: patch.isActive,
      pollIntervalSec: patch.pollIntervalSec,
      config: nextConfig,
      nextPollAt: patch.isActive === true ? this.clock.now() : undefined,
    }))!;

    await this.audit.record({
      actorId,
      action: 'source.updated',
      targetType: 'source',
      targetId: String(source.id),
      details: {
        channelId: source.channelId,
        isActive: updated.isActive,
        pollIntervalSec: updated.pollIntervalSec,
      },
    });
    return updated;
  }

  async setSourceCredentials(
    actorId: number,
    sourceId: number,
    credentials: SourceCredentials | null,
  ): Promise<ContentSource> {
    const { source } = await this.getSourceForActor(actorId, sourceId);
    if (!credentials || credentials.authType === 'none') {
      const updated = (await this.sources.setCredentialsEnc(source.id, null))!;
      await this.audit.record({
        actorId,
        action: 'source.credentials_cleared',
        targetType: 'source',
        targetId: String(source.id),
        details: { channelId: source.channelId },
      });
      return updated;
    }

    const validated = validateCredentials(credentials);
    const enc = await this.encryptCredentials(source.channelId, validated);
    const updated = (await this.sources.setCredentialsEnc(source.id, enc))!;
    await this.audit.record({
      actorId,
      action: 'source.credentials_updated',
      targetType: 'source',
      targetId: String(source.id),
      details: { channelId: source.channelId, authType: validated.authType },
    });
    return updated;
  }

  async deleteSource(actorId: number, sourceId: number): Promise<Channel> {
    const { source, channel } = await this.getSourceForActor(actorId, sourceId);
    await this.sources.delete(source.id);
    await this.audit.record({
      actorId,
      action: 'source.deleted',
      targetType: 'source',
      targetId: String(source.id),
      details: { channelId: channel.id, name: source.name, kind: source.kind },
    });
    return channel;
  }

  async listChannelItems(
    actorId: number,
    channelId: number,
    status: 'all' | ContentItemStatus = 'all',
    page = 1,
    pageSize = 6,
  ): Promise<PageResult<ContentItem>> {
    const channel = await this.assertChannelAccess(actorId, channelId);
    return this.items.listByChannel(channel.id, status, page, pageSize);
  }

  // ---------------------------------------------------------------------------
  // Live Dry-Run Testing (Source Test-Run)
  // ---------------------------------------------------------------------------

  /**
   * Perform an end-to-end live fetch & extraction test without writing to `content_items`.
   * Reports HTTP status, latency, discovered vs duplicate counts, warnings, and sample items.
   */
  async testSource(
    actorId: number,
    sourceId: number,
    opts?: { maxFullArticleFetches?: number },
  ): Promise<SourceTestResult> {
    const { source } = await this.getSourceForActor(actorId, sourceId);
    const withSecret = (await this.sources.getByIdWithSecret(source.id))!;
    const creds = await this.decryptCredentials(source.channelId, withSecret.credentialsEnc);
    const maxFetches = Math.max(0, Math.min(4, opts?.maxFullArticleFetches ?? 4));

    const extracted = await fetchAndExtractSource(this.httpFetch, {
      kind: source.kind,
      url: source.url,
      config: {
        ...source.config,
        // Keep interactive test-run snappy on both Node & Telegram Serverless
        maxItemsPerPoll: Math.min(source.config.maxItemsPerPoll, 15),
        maxFullArticleFetches: Math.min(source.config.maxFullArticleFetches, maxFetches),
      },
      credentials: creds,
      allowPrivateUrls: this.allowPrivateUrls,
    });

    const recentComparable: StoryComparable[] = (
      await this.items.listRecentByChannel(source.channelId, 14 * 86_400, 80)
    ).map((r) => ({
      title: r.title,
      bodyText: r.bodyText,
      summary: r.summary,
      canonicalUrl: r.canonicalUrl,
    }));

    const samples: SourceTestSample[] = [];
    let newCount = 0;
    let duplicateCount = 0;
    const batchDedupe = new Set<string>();

    for (const item of extracted.items) {
      const canonicalUrl = safeCanonicalizeUrl(item.url);
      const dedupeHash = await computeDedupeHash(item);
      const contentHash = await computeContentHash(item.title, item.bodyText);
      const candidate: StoryComparable = {
        title: item.title,
        bodyText: item.bodyText,
        summary: item.summary,
        canonicalUrl,
      };
      const isDup =
        batchDedupe.has(dedupeHash) ||
        (await this.items.existsByDedupeHash(source.channelId, dedupeHash)) ||
        (contentHash !== null &&
          (await this.items.existsByContentHash(source.channelId, contentHash))) ||
        findDuplicateStory(candidate, recentComparable) !== null;
      batchDedupe.add(dedupeHash);

      if (isDup) duplicateCount++;
      else {
        newCount++;
        recentComparable.push(candidate);
      }

      if (samples.length < 5) {
        const fullBody = (item.bodyText || item.summary || '').trim();
        samples.push({
          title: item.title,
          url: canonicalUrl,
          bodyPreview: fullBody.slice(0, 140),
          fullBodyText: fullBody.slice(0, 6000),
          mediaCount: item.media.length,
          media: item.media.slice(0, 5),
          publishedAt: item.publishedAt,
          isDuplicate: isDup,
        });
      }
    }

    await this.audit.record({
      actorId,
      action: 'source.tested',
      targetType: 'source',
      targetId: String(source.id),
      details: {
        httpStatus: extracted.httpStatus,
        foundCount: extracted.items.length,
        newCount,
        duplicateCount,
      },
    });

    return {
      source,
      httpStatus: extracted.httpStatus,
      elapsedMs: extracted.elapsedMs,
      foundCount: extracted.items.length,
      newCount,
      duplicateCount,
      warnings: extracted.warnings.slice(0, 5),
      samples,
    };
  }

  // ---------------------------------------------------------------------------
  // Live Polling, Two-Tier Deduplication & Scheduler
  // ---------------------------------------------------------------------------

  async pollSourceManual(actorId: number, sourceId: number): Promise<SourcePollResult> {
    await this.getSourceForActor(actorId, sourceId);
    return this.pollSource(sourceId, { manual: true, actorId });
  }

  async pollSource(
    sourceId: number,
    opts?: { manual?: boolean; actorId?: number },
  ): Promise<SourcePollResult> {
    const started = Date.now();
    const manual = opts?.manual === true;

    if (!manual) {
      const enabled = await this.platformSettings.isGlobalAutomationEnabled();
      if (!enabled) {
        return {
          status: 'skipped',
          sourceId,
          reason: 'global_automation_disabled',
          foundCount: 0,
          insertedCount: 0,
          duplicateCount: 0,
          elapsedMs: 0,
        };
      }
    }

    const source = await this.sources.getByIdWithSecret(sourceId);
    if (!source) {
      return {
        status: 'skipped',
        sourceId,
        reason: 'source_not_found',
        foundCount: 0,
        insertedCount: 0,
        duplicateCount: 0,
        elapsedMs: 0,
      };
    }

    const channel = await this.channels.getById(source.channelId);
    if (!channel || channel.status === 'archived') {
      return {
        status: 'skipped',
        sourceId,
        reason: 'channel_inactive',
        foundCount: 0,
        insertedCount: 0,
        duplicateCount: 0,
        elapsedMs: 0,
      };
    }
    if (!manual && (!source.isActive || channel.status !== 'active')) {
      return {
        status: 'skipped',
        sourceId,
        reason: 'paused_or_permissions_error',
        foundCount: 0,
        insertedCount: 0,
        duplicateCount: 0,
        elapsedMs: 0,
      };
    }

    try {
      const creds = await this.decryptCredentials(source.channelId, source.credentialsEnc);
      const result = await fetchAndExtractSource(this.httpFetch, {
        kind: source.kind,
        url: source.url,
        config: source.config,
        credentials: creds,
        conditional: manual ? undefined : { etag: source.etag, lastModified: source.lastModified },
        isAlreadySeen: (hash) => this.items.existsByDedupeHash(source.channelId, hash),
        allowPrivateUrls: this.allowPrivateUrls,
      });

      const nextPollAt = this.clock.now() + source.pollIntervalSec;
      if (result.notModified) {
        await this.sources.recordPollSuccess(source.id, {
          etag: result.etag,
          lastModified: result.lastModified,
          newItemsCount: 0,
          nextPollAt,
        });
        return {
          status: 'not_modified',
          sourceId: source.id,
          foundCount: 0,
          insertedCount: 0,
          duplicateCount: 0,
          elapsedMs: result.elapsedMs,
        };
      }

      const { insertedCount, duplicateCount } = await this.persistExtractedItems(
        source.channelId,
        source.id,
        result.items,
      );

      await this.sources.recordPollSuccess(source.id, {
        etag: result.etag,
        lastModified: result.lastModified,
        newItemsCount: insertedCount,
        nextPollAt,
      });

      if (manual && opts?.actorId) {
        await this.audit.record({
          actorId: opts.actorId,
          action: 'source.polled_manual',
          targetType: 'source',
          targetId: String(source.id),
          details: { foundCount: result.items.length, insertedCount, duplicateCount },
        });
      }

      this.logger.info('source.poll.ok', {
        sourceId: source.id,
        channelId: source.channelId,
        kind: source.kind,
        foundCount: result.items.length,
        insertedCount,
        duplicateCount,
        elapsedMs: result.elapsedMs,
      });

      return {
        status: 'ok',
        sourceId: source.id,
        foundCount: result.items.length,
        insertedCount,
        duplicateCount,
        elapsedMs: result.elapsedMs,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Exponential backoff on repeated failures (capped at 6 hours) so broken feeds don't burn budget.
      const factor = Math.min(16, 2 ** Math.min(4, source.consecutiveErrors));
      const backoff = Math.min(MAX_BACKOFF_SEC, source.pollIntervalSec * factor);
      await this.sources.recordPollFailure(source.id, message, this.clock.now() + backoff);

      this.logger.warn('source.poll.failed', {
        sourceId: source.id,
        channelId: source.channelId,
        consecutiveErrors: source.consecutiveErrors + 1,
        backoffSec: backoff,
        error: message,
      });

      return {
        status: 'error',
        sourceId: source.id,
        error: message,
        foundCount: 0,
        insertedCount: 0,
        duplicateCount: 0,
        elapsedMs: Math.max(0, Date.now() - started),
      };
    }
  }

  private async persistExtractedItems(
    channelId: number,
    sourceId: number,
    extracted: ExtractedItem[],
  ): Promise<{ insertedCount: number; duplicateCount: number }> {
    let insertedCount = 0;
    let duplicateCount = 0;

    // Prioritize freshest items first when publication timestamps exist.
    const ordered = [...extracted].sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0));
    const recentComparable: StoryComparable[] = (
      await this.items.listRecentByChannel(channelId, 14 * 86_400, 80)
    ).map((r) => ({
      title: r.title,
      bodyText: r.bodyText,
      summary: r.summary,
      canonicalUrl: r.canonicalUrl,
    }));

    for (const item of ordered) {
      const canonicalUrl = safeCanonicalizeUrl(item.url);
      const dedupeHash = await computeDedupeHash(item);
      const contentHash = await computeContentHash(item.title, item.bodyText);
      const candidate: StoryComparable = {
        title: item.title,
        bodyText: item.bodyText,
        summary: item.summary,
        canonicalUrl,
      };

      // Secondary cross-source syndication & semantic near-duplicate check within the same channel
      const isExactContentDup =
        contentHash !== null && (await this.items.existsByContentHash(channelId, contentHash));
      const isSemanticDup =
        !isExactContentDup && findDuplicateStory(candidate, recentComparable) !== null;
      const isCrossSourceDuplicate = isExactContentDup || isSemanticDup;

      const status: ContentItemStatus = isCrossSourceDuplicate ? 'duplicate' : 'discovered';
      const res = await this.items.insertIfNew({
        channelId,
        sourceId,
        externalId: item.externalId,
        canonicalUrl,
        dedupeHash,
        contentHash,
        status,
        title: item.title,
        bodyText: item.bodyText,
        summary: item.summary,
        author: item.author,
        publishedAt: item.publishedAt,
        media: item.media,
        tags: item.tags,
      });

      if (!res.inserted || isCrossSourceDuplicate) {
        duplicateCount++;
      } else {
        insertedCount++;
        recentComparable.push(candidate);
      }
    }

    return { insertedCount, duplicateCount };
  }

  /** Enqueue durable `source.poll` jobs for active due sources with per-channel concurrency isolation. */
  async enqueueDueSourcePolls(limit = 20): Promise<number> {
    const enabled = await this.platformSettings.isGlobalAutomationEnabled();
    if (!enabled) return 0;

    const due = await this.sources.listDueSources(limit);
    const windowBucket = Math.floor(this.clock.now() / 300);
    let enqueued = 0;
    for (const src of due) {
      const jobId = await this.jobs.enqueue(
        'source.poll',
        { sourceId: src.id },
        {
          priority: 100,
          maxAttempts: 2,
          idempotencyKey: `src_poll:${src.id}:${src.nextPollAt}:${windowBucket}`,
          concurrencyKey: `channel:${src.channelId}`,
        },
      );
      if (jobId !== null) enqueued++;
    }
    return enqueued;
  }

  async pruneStaleItems(): Promise<number> {
    await this.items.resetStuckProcessing(600);
    return this.items.pruneStale();
  }

  async stats(): Promise<{ total: number; active: number; failing: number }> {
    return this.sources.countStats();
  }

  // ---------------------------------------------------------------------------
  // Internal Auth & Crypto Helpers
  // ---------------------------------------------------------------------------

  private async assertChannelAccess(actorId: number, channelId: number): Promise<Channel> {
    const actor = await this.users.getById(actorId);
    if (!actor || actor.isBanned) {
      throw new DomainError('FORBIDDEN', 'Account is not authorized.');
    }
    const channel = await this.channels.getById(channelId);
    if (!channel) throw new DomainError('NOT_FOUND', `Channel #${channelId} not found.`);
    if (channel.ownerUserId !== actorId && actor.role !== 'super_admin') {
      throw new DomainError('FORBIDDEN', 'You do not have permission to manage this channel.');
    }
    return channel;
  }

  private async encryptCredentials(channelId: number, creds: SourceCredentials): Promise<string> {
    if (!this.secretBox) {
      throw new DomainError(
        'CONFLICT',
        'ENCRYPTION_KEY is not configured on this instance. Set ENCRYPTION_KEY before saving encrypted source credentials.',
        { errorKey: 'encryption_key_missing' },
      );
    }
    try {
      return await this.secretBox.encrypt(JSON.stringify(creds), sourceAad(channelId));
    } catch {
      throw new DomainError('CONFLICT', 'Failed to encrypt source credentials.', {
        errorKey: 'encryption_encrypt_failed',
      });
    }
  }

  private async decryptCredentials(
    channelId: number,
    envelope: string | null,
  ): Promise<SourceCredentials | null> {
    if (!envelope) return null;
    if (!this.secretBox) {
      throw new DomainError(
        'CONFLICT',
        'Cannot decrypt source credentials: ENCRYPTION_KEY is not configured.',
        { errorKey: 'encryption_key_missing' },
      );
    }
    try {
      const raw = await this.secretBox.decrypt(envelope, sourceAad(channelId));
      return JSON.parse(raw) as SourceCredentials;
    } catch {
      throw new DomainError(
        'CONFLICT',
        'Cannot decrypt source credentials: ENCRYPTION_KEY mismatch or corrupted data.',
        { errorKey: 'encryption_decrypt_failed' },
      );
    }
  }
}
