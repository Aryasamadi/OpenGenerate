import { validateTelegramHtml } from '../i18n/html-validator.js';
import { extractArticleFromHtml } from '../ingestion/html.js';
import { findDuplicateStory, type StoryComparable } from '../ingestion/similarity.js';
import type { MediaAttachment } from '../ingestion/types.js';
import { assertPublicHttpUrl } from '../ingestion/url-guard.js';
import type { JobQueue } from '../jobs/queue.js';
import {
  assembleTelegramPost,
  findBlockedKeyword,
  formatDeepArticleHtml,
  type MediaCandidate,
  selectPostMedia,
  selectPostMediaCandidates,
} from '../pipeline/formatter.js';
import {
  buildProcessingPrompt,
  isPersianLanguage,
  validateProcessedOutput,
} from '../pipeline/prompts.js';
import {
  computeNextPublishTime,
  getLocalHourInTimezone,
  isWithinQuietHours,
  nextUtcMidnight,
} from '../pipeline/schedule.js';
import type { Clock, HttpFetch, Logger } from '../ports.js';
import { buildTelegramPostUrl } from '../storage/article-links-repository.js';
import type { Channel, ChannelRepository } from '../storage/phase3-repositories.js';
import type {
  ContentItem,
  ContentItemRepository,
  SourceRepository,
} from '../storage/phase4-repositories.js';
import type {
  ChannelPost,
  PostListFilter,
  PostRepository,
} from '../storage/phase6-repositories.js';
import type { AuditRepository, PageResult, UserRepository } from '../storage/repositories.js';
import { type BotApi, TelegramApiError, type UploadFile } from '../telegram/api.js';
import type { AiService } from './ai.js';
import type { ArticleLinkService } from './articles.js';
import { DomainError } from './errors.js';
import type { PlanService } from './plans.js';
import type { PlatformSettingsService } from './platform-settings.js';
import type { SourceService } from './sources.js';

export interface ProcessItemResult {
  status: 'pending_review' | 'scheduled' | 'rejected' | 'skipped' | 'error';
  itemId: number;
  post?: ChannelPost;
  reason?: string;
  error?: string;
}

export interface PublishPostResult {
  status: 'published' | 'rescheduled' | 'failed' | 'uncertain' | 'skipped';
  postId: number;
  post?: ChannelPost;
  telegramMessageId?: number;
  articleToken?: string;
  scheduledFor?: number;
  reason?: string;
  error?: string;
}

export interface EndToEndTestResult {
  channel: Channel;
  sourceName: string;
  originalTitle: string;
  renderedHtml: string;
  category: string;
  relevanceScore: number;
  minRelevanceScore: number;
  isAd: boolean;
  adReason: string | null;
  blockedKeyword: string | null;
  wouldPublish: boolean;
  mediaType: 'photo' | 'video' | null;
  aiModel: string | null;
  latencyMs: number;
}

export type DiagnosticStageKey =
  | 'channel_permissions'
  | 'ai_connection'
  | 'content_extraction'
  | 'ai_generation'
  | 'formatting'
  | 'telegram_publish';

export type DiagnosticFailureCode =
  | 'incorrect_channel_config'
  | 'missing_bot_permissions'
  | 'missing_publish_permissions'
  | 'channel_paused'
  | 'no_ai_provider'
  | 'no_ai_model'
  | 'provider_circuit_open'
  | 'provider_connection_failed'
  | 'invalid_api_key'
  | 'unsupported_model'
  | 'ai_rate_limited'
  | 'invalid_ai_response'
  | 'ai_request_failed'
  | 'content_extraction_failed'
  | 'formatting_error'
  | 'telegram_api_error';

export interface DiagnosticStageResult {
  key: DiagnosticStageKey;
  status: 'ok' | 'warn' | 'fail' | 'skipped';
  code?: DiagnosticFailureCode;
  detail?: string;
  latencyMs?: number;
}

export interface DiagnosticProgressEvent {
  stage: DiagnosticStageKey;
  phase: 'running' | 'done';
  status?: DiagnosticStageResult['status'];
  percent: number;
  detail?: string;
}

export interface ChannelDiagnosticResult {
  ok: boolean;
  channel: Channel;
  stages: DiagnosticStageResult[];
  sourceName: string;
  usedSyntheticSample: boolean;
  title: string | null;
  renderedHtml: string | null;
  postPreviewSnippet: string | null;
  mediaType: 'photo' | 'video' | null;
  mediaUrl: string | null;
  deepArticleUrl: string | null;
  aiProviderName: string | null;
  aiModelId: string | null;
  relevanceScore: number | null;
  isAd: boolean | null;
  blockedKeyword: string | null;
  wouldPublish: boolean;
  testMessageId: number | null;
  testPostUrl: string | null;
  totalLatencyMs: number;
  technicalDetails: string[];
}

export class PipelineService {
  private botInfoCache: { id: number; username: string | null } | null = null;

  constructor(
    private readonly posts: PostRepository,
    private readonly items: ContentItemRepository,
    private readonly sources: SourceRepository,
    private readonly channels: ChannelRepository,
    private readonly users: UserRepository,
    private readonly audit: AuditRepository,
    private readonly jobs: JobQueue,
    private readonly api: BotApi,
    private readonly clock: Clock,
    private readonly logger: Logger,
    private readonly ai: AiService,
    private readonly plans: PlanService,
    private readonly platformSettings: PlatformSettingsService,
    private readonly sourceService: SourceService,
    private readonly articles?: ArticleLinkService,
    private readonly httpFetch?: HttpFetch,
    private readonly allowPrivateUrls = false,
  ) {}

  // ---------------------------------------------------------------------------
  // Stage 1: Content Processing (Pre-Filter -> Dedupe -> AI -> Ad/Relevance -> Format -> Route)
  // ---------------------------------------------------------------------------

  async processItem(
    contentItemId: number,
    opts?: { manual?: boolean; actorId?: number },
  ): Promise<ProcessItemResult> {
    const manual = opts?.manual === true;
    if (!manual && !(await this.platformSettings.isGlobalAutomationEnabled())) {
      return { status: 'skipped', itemId: contentItemId, reason: 'global_automation_disabled' };
    }

    // Atomically claim discovered item so concurrent workers never double-spend AI quota
    const item = await this.items.claimForProcessing(contentItemId);
    if (!item) {
      return { status: 'skipped', itemId: contentItemId, reason: 'not_discovered_or_claimed' };
    }

    const channel = await this.channels.getById(item.channelId);
    if (!channel || channel.status === 'archived' || (!manual && channel.status !== 'active')) {
      await this.items.setStatus(item.id, 'discovered');
      return { status: 'skipped', itemId: item.id, reason: 'channel_inactive' };
    }

    const cfg = channel.contentConfig;

    // 0. Pre-AI semantic story deduplication against recently published/scheduled/pending posts
    const recentPosts = await this.posts.listRecentByChannel(channel.id, 40);
    const recentComparable: StoryComparable[] = recentPosts.map((p) => ({
      title: p.title,
      summary: p.summary,
      bodyText: p.bodyHtml,
      canonicalUrl: p.sourceUrl,
    }));
    const preDup = findDuplicateStory(
      {
        title: item.title,
        bodyText: item.bodyText,
        summary: item.summary,
        canonicalUrl: item.canonicalUrl,
      },
      recentComparable,
    );
    if (preDup) {
      await this.items.setStatus(item.id, 'duplicate');
      this.logger.info('pipeline.process.duplicate_skipped', {
        itemId: item.id,
        channelId: channel.id,
        reason: preDup.check.reason,
        score: Number(preDup.check.score.toFixed(2)),
      });
      return {
        status: 'skipped',
        itemId: item.id,
        reason: `duplicate_story:${preDup.check.reason}`,
      };
    }

    // 1. Pre-AI blocked keyword filter (saves AI quota & cost!)
    const blocked = findBlockedKeyword(`${item.title}\n${item.bodyText}`, cfg.blockedKeywords);
    if (blocked) {
      const assembled = assembleTelegramPost({
        title: item.title,
        bodyHtml: item.summary ?? item.bodyText.slice(0, 600),
        hashtags: [],
        sourceUrl: item.canonicalUrl,
        language: channel.language,
        config: cfg,
        mediaType: null,
        mediaUrl: null,
      });
      const { post } = await this.posts.createIfAbsent({
        channelId: channel.id,
        contentItemId: item.id,
        status: 'rejected',
        title: item.title,
        bodyHtml: assembled.bodyHtml,
        summary: item.summary,
        category: 'Blocked',
        hashtags: [],
        relevanceScore: 0,
        isAd: false,
        adReason: null,
        mediaType: null,
        mediaUrl: null,
        sourceUrl: item.canonicalUrl,
        renderedHtml: assembled.renderedHtml,
        scheduledFor: null,
        aiProviderId: null,
        aiModelId: null,
        lastError: `Filtered by blocked keyword: "${blocked}"`,
      });
      await this.items.setStatus(item.id, 'rejected');
      return { status: 'rejected', itemId: item.id, post, reason: `blocked_keyword:${blocked}` };
    }

    // 2. Process with Multi-Provider AI (BYOK + Public fallback + Circuit Breaker + JSON Repair)
    const recentTitles = recentPosts.slice(0, 8).map((p) => p.title);
    const prompt = buildProcessingPrompt(channel, item, { recentTitles });
    let aiData: ReturnType<typeof validateProcessedOutput>;
    let providerId: number;
    let modelId: string;

    try {
      const res = await this.ai.completeJson(
        {
          channelId: channel.id,
          userId: opts?.actorId ?? channel.ownerUserId,
          operation: 'process',
          role: 'default',
          systemPrompt: prompt.systemPrompt,
          messages: prompt.messages,
          temperature: 0.4,
          maxTokens: 4096,
          enforceQuota: true,
        },
        validateProcessedOutput,
      );
      aiData = res.data;
      providerId = res.execution.providerId;
      modelId = res.execution.model;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isQuota = err instanceof DomainError && err.code === 'LIMIT_EXCEEDED';
      // If daily AI quota hit, revert to 'discovered' so it retries tomorrow rather than failing permanently
      await this.items.setStatus(item.id, isQuota ? 'discovered' : 'failed');
      this.logger.warn('pipeline.process.failed', {
        itemId: item.id,
        channelId: channel.id,
        isQuota,
        error: msg,
      });
      return { status: 'error', itemId: item.id, error: msg };
    }

    // 2b. Post-AI semantic deduplication (catches cross-language / cross-source rewrites that
    //     only become obviously identical once translated/summarized into the channel language!)
    const postDup =
      aiData.isDuplicate ||
      findDuplicateStory(
        {
          title: aiData.title,
          summary: aiData.summary,
          bodyText: aiData.body,
          canonicalUrl: item.canonicalUrl,
        },
        recentComparable,
      ) !== null;
    if (postDup) {
      await this.items.setStatus(item.id, 'duplicate');
      this.logger.info('pipeline.process.post_ai_duplicate_skipped', {
        itemId: item.id,
        channelId: channel.id,
        aiFlagged: aiData.isDuplicate,
      });
      return { status: 'skipped', itemId: item.id, reason: 'duplicate_story:post_ai' };
    }

    // 3. Apply channel media & formatting rules (with on-demand page media discovery & duplicate-banner guard)
    const rejectedForAd = cfg.adFilterEnabled && aiData.isAd;
    const rejectedForRel = aiData.relevanceScore < cfg.minRelevanceScore;
    const recentMediaUrls = new Set<string>(
      recentPosts.map((p) => p.mediaUrl).filter((u): u is string => Boolean(u)),
    );
    let effectiveMedia: MediaAttachment[] = item.media;
    if (
      !rejectedForAd &&
      !rejectedForRel &&
      cfg.mediaMode !== 'text_only' &&
      item.canonicalUrl &&
      selectPostMediaCandidates(effectiveMedia, cfg.mediaMode, recentMediaUrls).length === 0
    ) {
      const discoveredMedia = await this.enrichMediaFromUrl(item.canonicalUrl);
      if (discoveredMedia.length > 0) {
        effectiveMedia = [...effectiveMedia, ...discoveredMedia];
      }
    }
    const mediaPick = selectPostMedia(effectiveMedia, cfg.mediaMode, recentMediaUrls);
    const assembled = assembleTelegramPost({
      title: aiData.title,
      bodyHtml: aiData.body,
      hashtags: aiData.hashtags,
      sourceUrl: item.canonicalUrl,
      language: channel.language,
      config: cfg,
      mediaType: mediaPick.mediaType,
      mediaUrl: mediaPick.mediaUrl,
    });

    // 4. Evaluate Ad Filter & Min Relevance Score
    if (rejectedForAd || rejectedForRel) {
      const reason = rejectedForAd
        ? `Advertisement detected${aiData.adReason ? `: ${aiData.adReason}` : ''}`
        : `Low relevance score (${aiData.relevanceScore}% < ${cfg.minRelevanceScore}%)`;
      const { post } = await this.posts.createIfAbsent({
        channelId: channel.id,
        contentItemId: item.id,
        status: 'rejected',
        title: aiData.title,
        bodyHtml: assembled.bodyHtml,
        deepArticleHtml: aiData.deepArticle,
        summary: aiData.summary,
        category: aiData.category,
        hashtags: assembled.hashtags,
        relevanceScore: aiData.relevanceScore,
        isAd: aiData.isAd,
        adReason: aiData.adReason,
        mediaType: assembled.mediaType,
        mediaUrl: assembled.mediaUrl,
        sourceUrl: item.canonicalUrl,
        renderedHtml: assembled.renderedHtml,
        scheduledFor: null,
        aiProviderId: providerId,
        aiModelId: modelId,
        lastError: reason,
      });
      await this.items.setStatus(item.id, 'rejected');
      return { status: 'rejected', itemId: item.id, post, reason };
    }

    // 5. Route according to channel publishMode ('manual' -> review queue; 'auto' -> schedule respecting quiet hours)
    const now = this.clock.now();
    if (channel.publishMode === 'auto') {
      const scheduledFor = computeNextPublishTime(
        now,
        channel.timezone,
        channel.quietHoursStart,
        channel.quietHoursEnd,
      );
      const { post } = await this.posts.createIfAbsent({
        channelId: channel.id,
        contentItemId: item.id,
        status: 'scheduled',
        title: aiData.title,
        bodyHtml: assembled.bodyHtml,
        deepArticleHtml: aiData.deepArticle,
        summary: aiData.summary,
        category: aiData.category,
        hashtags: assembled.hashtags,
        relevanceScore: aiData.relevanceScore,
        isAd: aiData.isAd,
        adReason: aiData.adReason,
        mediaType: assembled.mediaType,
        mediaUrl: assembled.mediaUrl,
        sourceUrl: item.canonicalUrl,
        renderedHtml: assembled.renderedHtml,
        scheduledFor,
        aiProviderId: providerId,
        aiModelId: modelId,
      });
      await this.items.setStatus(item.id, 'scheduled');
      await this.enqueuePublishJob(post.id, channel.id, scheduledFor);
      return { status: 'scheduled', itemId: item.id, post };
    }

    const { post } = await this.posts.createIfAbsent({
      channelId: channel.id,
      contentItemId: item.id,
      status: 'pending_review',
      title: aiData.title,
      bodyHtml: assembled.bodyHtml,
      deepArticleHtml: aiData.deepArticle,
      summary: aiData.summary,
      category: aiData.category,
      hashtags: assembled.hashtags,
      relevanceScore: aiData.relevanceScore,
      isAd: aiData.isAd,
      adReason: aiData.adReason,
      mediaType: assembled.mediaType,
      mediaUrl: assembled.mediaUrl,
      sourceUrl: item.canonicalUrl,
      renderedHtml: assembled.renderedHtml,
      scheduledFor: null,
      aiProviderId: providerId,
      aiModelId: modelId,
    });
    await this.items.setStatus(item.id, 'pending_review');
    return { status: 'pending_review', itemId: item.id, post };
  }

  /** Process up to `limit` pending discovered items for a specific channel on demand. */
  async processChannelPending(
    actorId: number,
    channelId: number,
    limit = 5,
  ): Promise<{
    processed: number;
    pendingReview: number;
    scheduled: number;
    rejected: number;
    errors: number;
    lastError: string | null;
  }> {
    await this.assertChannelAccess(actorId, channelId);
    const capped = Math.min(10, Math.max(1, limit));
    let pending = await this.items.listPendingByChannel(channelId, capped);
    if (pending.length === 0) {
      // Recover recent items that failed during an earlier AI outage so manual processing can retry them
      const recovered = await this.items.requeueRecentFailedForChannel(
        channelId,
        48 * 3600,
        capped,
      );
      if (recovered > 0) {
        pending = await this.items.listPendingByChannel(channelId, capped);
      }
    }
    let pendingReview = 0;
    let scheduled = 0;
    let rejected = 0;
    let errors = 0;
    let lastError: string | null = null;
    for (const item of pending) {
      const res = await this.processItem(item.id, { manual: true, actorId });
      if (res.status === 'pending_review') pendingReview++;
      else if (res.status === 'scheduled') scheduled++;
      else if (res.status === 'rejected') rejected++;
      else if (res.status === 'error') {
        errors++;
        if (res.error) lastError = res.error;
      }
    }
    return {
      processed: pendingReview + scheduled + rejected,
      pendingReview,
      scheduled,
      rejected,
      errors,
      lastError,
    };
  }

  // ---------------------------------------------------------------------------
  // Stage 2: Resilient Publishing with Quiet Hours, Quota & `uncertain` Recovery
  // ---------------------------------------------------------------------------

  async publishPost(
    postId: number,
    opts?: { manual?: boolean; actorId?: number; allowUncertain?: boolean },
  ): Promise<PublishPostResult> {
    const manual = opts?.manual === true;
    if (!manual && !(await this.platformSettings.isGlobalAutomationEnabled())) {
      return { status: 'skipped', postId, reason: 'global_automation_disabled' };
    }

    const preview = await this.posts.getById(postId);
    if (!preview) return { status: 'skipped', postId, reason: 'not_found' };
    if (preview.status === 'published') {
      return { status: 'skipped', postId, post: preview, reason: 'already_published' };
    }

    const channel = await this.channels.getById(preview.channelId);
    if (!channel || channel.status === 'archived') {
      return { status: 'skipped', postId, reason: 'channel_archived' };
    }
    if (!channel.botCanPost || (!manual && channel.status !== 'active')) {
      const updated = (await this.posts.markFailed(
        preview.id,
        'Channel is paused or bot lacks "Post Messages" permission.',
      ))!;
      return {
        status: 'failed',
        postId,
        post: updated,
        error: updated.lastError ?? undefined,
      };
    }

    const now = this.clock.now();
    // Respect quiet hours for automated/scheduled publishing (manual "Publish Now" overrides)
    if (!manual) {
      const localHour = getLocalHourInTimezone(now, channel.timezone);
      if (isWithinQuietHours(localHour, channel.quietHoursStart, channel.quietHoursEnd)) {
        const nextAllowed = computeNextPublishTime(
          now,
          channel.timezone,
          channel.quietHoursStart,
          channel.quietHoursEnd,
        );
        const rescheduled = (await this.posts.markRescheduled(preview.id, nextAllowed, null))!;
        await this.enqueuePublishJob(postId, channel.id, nextAllowed);
        return {
          status: 'rescheduled',
          postId,
          post: rescheduled,
          scheduledFor: nextAllowed,
          reason: 'quiet_hours',
        };
      }
    }

    // Single-statement atomic claim prevents double-publishing under concurrent workers!
    const claimed = await this.posts.claimForPublish(postId, opts?.allowUncertain === true);
    if (!claimed) {
      return { status: 'skipped', postId, reason: 'already_claimed_or_invalid_status' };
    }

    // Consume daily publishing quota atomically BEFORE invoking Telegram send API
    const quota = await this.plans.consumeDailyQuota(channel.ownerUserId, 'posts_published', 1);
    if (!quota.allowed) {
      const nextDay = nextUtcMidnight(now);
      if (manual) {
        await this.posts.markRescheduled(
          claimed.id,
          nextDay,
          `Daily publish quota reached (${quota.used}/${quota.limit}).`,
        );
        throw new DomainError(
          'LIMIT_EXCEEDED',
          `Daily post quota reached (${quota.used}/${quota.limit}). Upgrade your plan or wait until tomorrow UTC.`,
        );
      }
      const rescheduled = (await this.posts.markRescheduled(
        claimed.id,
        nextDay,
        `Deferred: daily post quota reached (${quota.used}/${quota.limit}).`,
      ))!;
      await this.enqueuePublishJob(claimed.id, channel.id, nextDay);
      return {
        status: 'rescheduled',
        postId: claimed.id,
        post: rescheduled,
        scheduledFor: nextDay,
        reason: 'daily_post_quota',
      };
    }

    // Prepare optional opaque "بیشتر… / More…" inline hyperlink (NO inline button below channel post!)
    let pendingArticleToken: string | null = null;
    let publishRenderedHtml = claimed.renderedHtml;
    const sourceItem = await this.items.getById(claimed.contentItemId);
    if (this.articles && channel.contentConfig.continueReadingEnabled) {
      const botInfo = await this.getBotInfo();
      if (botInfo?.username) {
        pendingArticleToken = this.articles.generateToken();
        const deepLinkUrl = this.articles.buildDeepLinkUrl(botInfo.username, pendingArticleToken);
        const reassembled = assembleTelegramPost({
          title: claimed.title,
          bodyHtml: claimed.bodyHtml,
          hashtags: claimed.hashtags,
          sourceUrl: claimed.sourceUrl,
          language: channel.language,
          config: channel.contentConfig,
          mediaType: claimed.mediaType,
          mediaUrl: claimed.mediaUrl,
          continueReadingUrl: deepLinkUrl,
        });
        publishRenderedHtml = reassembled.renderedHtml;
      }
    }

    const fallbackCandidates = selectPostMediaCandidates(
      sourceItem?.media ?? [],
      channel.contentConfig.mediaMode,
    ).filter((c) => c.mediaUrl !== claimed.mediaUrl);

    // Dispatch to Telegram Bot API
    try {
      const sent = await this.sendPostPayloadToTelegram(channel, {
        renderedHtml: publishRenderedHtml,
        mediaType: claimed.mediaType,
        mediaUrl: claimed.mediaUrl,
        fallbackCandidates,
        sourceUrl: claimed.sourceUrl,
        logContext: { postId: claimed.id },
      });
      const sentMessageId = sent.messageId;
      const published = (await this.posts.markPublished(claimed.id, sentMessageId))!;
      await this.items.setStatus(claimed.contentItemId, 'published');

      // Non-fatal live channel username self-healing when Telegram reports a renamed handle
      if (sent.chatUsername && sent.chatUsername !== channel.username) {
        await this.channels.updateUsername(channel.id, sent.chatUsername).catch((e) => {
          this.logger.debug('pipeline.channel_username_refresh_failed', {
            channelId: channel.id,
            error: e instanceof Error ? e.message : String(e),
          });
        });
      }

      // Persist 1:1 opaque deep-link record ONLY after Telegram confirms delivery (zero orphans!)
      let savedToken: string | undefined;
      if (this.articles && pendingArticleToken) {
        try {
          const fullBodyHtml = formatDeepArticleHtml({
            title: claimed.title,
            deepArticleHtml: claimed.deepArticleHtml,
            channelBodyHtml: claimed.bodyHtml,
            summary: claimed.summary,
            category: claimed.category,
            rawSourceText: sourceItem?.bodyText ?? null,
            language: channel.language,
          });
          const link = await this.articles.savePublishedArticleLink({
            token: pendingArticleToken,
            postId: claimed.id,
            channel,
            telegramMessageId: sentMessageId,
            observedChannelUsername: sent.chatUsername,
            title: claimed.title,
            fullBodyHtml,
            sourceUrl: claimed.sourceUrl,
            mediaType: claimed.mediaType,
            mediaUrl: claimed.mediaUrl,
          });
          savedToken = link.token;
        } catch (linkErr) {
          this.logger.warn('pipeline.article_link_save_failed', {
            postId: claimed.id,
            channelId: channel.id,
            error: linkErr instanceof Error ? linkErr.message : String(linkErr),
          });
        }
      }

      await this.audit.record({
        actorId: opts?.actorId ?? null,
        action: opts?.allowUncertain ? 'post.uncertain_retry_published' : 'post.published',
        targetType: 'post',
        targetId: String(claimed.id),
        details: {
          channelId: channel.id,
          telegramMessageId: sentMessageId,
          manual,
          mediaType: claimed.mediaType,
          hasArticleLink: Boolean(savedToken),
        },
      });
      return {
        status: 'published',
        postId: claimed.id,
        post: published,
        telegramMessageId: sentMessageId,
        articleToken: savedToken,
      };
    } catch (err) {
      if (err instanceof TelegramApiError) {
        // 429 Too Many Requests: reschedule cleanly using Telegram's retry_after
        if (err.code === 429) {
          const retryAfter = err.parameters.retry_after ?? 30;
          const nextTry = now + Math.max(5, retryAfter) + 2;
          const rescheduled = (await this.posts.markRescheduled(
            claimed.id,
            nextTry,
            `Telegram 429 rate limit — retrying in ${retryAfter}s`,
          ))!;
          await this.enqueuePublishJob(claimed.id, channel.id, nextTry);
          return {
            status: 'rescheduled',
            postId: claimed.id,
            post: rescheduled,
            scheduledFor: nextTry,
            reason: 'telegram_rate_limit',
          };
        }

        // Definite Telegram API rejection (400/403/404) -> post was NOT sent; safe to mark failed
        const failed = (await this.posts.markFailed(
          claimed.id,
          `Telegram ${err.code}: ${err.description}`,
        ))!;
        await this.items.setStatus(claimed.contentItemId, 'failed');
        this.logger.warn('pipeline.publish.telegram_error', {
          postId: claimed.id,
          channelId: channel.id,
          code: err.code,
          error: err.description,
        });
        return {
          status: 'failed',
          postId: claimed.id,
          post: failed,
          error: failed.lastError ?? undefined,
        };
      }

      // Non-TelegramApiError (network timeout / dropped socket / unknown transport failure):
      // Telegram MAY have already delivered the post! Mark `uncertain` instead of blindly duplicating!
      const rawMsg = err instanceof Error ? err.message : String(err);
      const uncertain = (await this.posts.markUncertain(
        claimed.id,
        `Delivery uncertain after network/timeout error (${rawMsg}). Inspect your channel before retrying.`,
      ))!;
      this.logger.error('pipeline.publish.uncertain', {
        postId: claimed.id,
        channelId: channel.id,
        error: rawMsg,
      });
      await this.audit.record({
        actorId: opts?.actorId ?? null,
        action: 'post.publish_uncertain',
        targetType: 'post',
        targetId: String(claimed.id),
        details: { channelId: channel.id, error: rawMsg },
      });
      return {
        status: 'uncertain',
        postId: claimed.id,
        post: uncertain,
        error: uncertain.lastError ?? undefined,
      };
    }
  }

  private async sendPostPayloadToTelegram(
    channel: Channel,
    payload: {
      renderedHtml: string;
      mediaType: 'photo' | 'video' | null;
      mediaUrl: string | null;
      fallbackCandidates?: readonly MediaCandidate[];
      sourceUrl?: string | null;
      logContext?: Record<string, unknown>;
    },
  ): Promise<{ messageId: number; chatUsername: string | null }> {
    const extractUsername = (chat: unknown): string | null => {
      if (chat && typeof chat === 'object' && 'username' in chat) {
        const u = (chat as { username?: unknown }).username;
        if (typeof u === 'string' && u.trim()) return u.trim();
      }
      return null;
    };

    const candidates: MediaCandidate[] = [];
    if (payload.mediaType && payload.mediaUrl) {
      candidates.push({ mediaType: payload.mediaType, mediaUrl: payload.mediaUrl });
    }
    for (const extra of payload.fallbackCandidates ?? []) {
      if (candidates.length >= 4) break;
      if (!candidates.some((c) => c.mediaUrl === extra.mediaUrl)) {
        candidates.push(extra);
      }
    }

    for (const cand of candidates) {
      const method = cand.mediaType === 'video' ? 'sendVideo' : 'sendPhoto';
      const field = cand.mediaType === 'video' ? 'video' : 'photo';

      // 1. Try direct remote URL (fast, zero egress)
      try {
        const msg =
          method === 'sendVideo'
            ? await this.api.call('sendVideo', {
                chat_id: channel.telegramChatId,
                video: cand.mediaUrl,
                caption: payload.renderedHtml,
                parse_mode: 'HTML',
              })
            : await this.api.call('sendPhoto', {
                chat_id: channel.telegramChatId,
                photo: cand.mediaUrl,
                caption: payload.renderedHtml,
                parse_mode: 'HTML',
              });
        return { messageId: msg.message_id, chatUsername: extractUsername(msg.chat) };
      } catch (err) {
        if (!(err instanceof TelegramApiError && err.code === 400)) throw err;
        this.logger.warn(`pipeline.publish.${field}_url_failed`, {
          ...payload.logContext,
          error: err.description,
        });
      }

      // 2. Fallback: download validated binary directly and upload via InputFile/FormData
      //    (solves hotlink-protected / Cloudflare / CDN-restricted news sites!)
      const upload = await this.downloadMediaAsUploadFile(
        cand.mediaUrl,
        cand.mediaType,
        payload.sourceUrl,
      );
      if (upload) {
        try {
          const msg =
            method === 'sendVideo'
              ? await this.api.call('sendVideo', {
                  chat_id: channel.telegramChatId,
                  video: upload,
                  caption: payload.renderedHtml,
                  parse_mode: 'HTML',
                })
              : await this.api.call('sendPhoto', {
                  chat_id: channel.telegramChatId,
                  photo: upload,
                  caption: payload.renderedHtml,
                  parse_mode: 'HTML',
                });
          return { messageId: msg.message_id, chatUsername: extractUsername(msg.chat) };
        } catch (upErr) {
          if (!(upErr instanceof TelegramApiError && upErr.code === 400)) throw upErr;
          this.logger.warn(`pipeline.publish.${field}_upload_failed`, {
            ...payload.logContext,
            error: upErr.description,
          });
        }
      }
    }

    // 3. Guaranteed text-only fallback when no media is available or deliverable
    const sent = await this.api.call('sendMessage', {
      chat_id: channel.telegramChatId,
      text: payload.renderedHtml,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    });
    return { messageId: sent.message_id, chatUsername: extractUsername(sent.chat) };
  }

  /** Fetch an article's HTML page on demand to extract og:image / twitter:image / video when RSS had none. */
  private async enrichMediaFromUrl(articleUrl: string): Promise<MediaAttachment[]> {
    if (!this.httpFetch) return [];
    try {
      assertPublicHttpUrl(articleUrl, { allowPrivate: this.allowPrivateUrls });
      const res = await this.httpFetch(articleUrl, {
        method: 'GET',
        headers: {
          'User-Agent': 'OpenGenerateBot/1.0 (+https://github.com/Aryasamadi/OpenGenerate)',
          Accept: 'text/html, application/xhtml+xml;q=0.9, */*;q=0.1',
        },
        timeoutMs: 10_000,
        maxBytes: 2 * 1024 * 1024,
      });
      if (!res.ok) return [];
      const ct = (res.headers.get('content-type') ?? '').toLowerCase();
      if (ct && !ct.includes('html') && !ct.includes('xml')) return [];
      const html = await res.text();
      return extractArticleFromHtml(html, res.url || articleUrl).media;
    } catch {
      return [];
    }
  }

  /** Download a validated public image/video binary for direct multipart upload to Telegram. */
  private async downloadMediaAsUploadFile(
    mediaUrl: string,
    mediaType: 'photo' | 'video',
    refererUrl?: string | null,
  ): Promise<UploadFile | null> {
    if (!this.httpFetch) return null;
    try {
      assertPublicHttpUrl(mediaUrl, { allowPrivate: this.allowPrivateUrls });
      const maxBytes = mediaType === 'video' ? 15 * 1024 * 1024 : 5 * 1024 * 1024;
      const headers: Record<string, string> = {
        'User-Agent': 'Mozilla/5.0 (compatible; OpenGenerateBot/1.0)',
        Accept: mediaType === 'video' ? 'video/*,*/*;q=0.5' : 'image/*,*/*;q=0.5',
      };
      if (refererUrl && /^https?:\/\//i.test(refererUrl)) {
        headers.Referer = refererUrl;
      }
      const res = await this.httpFetch(mediaUrl, {
        method: 'GET',
        headers,
        timeoutMs: 12_000,
        maxBytes,
      });
      if (!res.ok || typeof res.bytes !== 'function') return null;

      const rawMime = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      const bytes = await res.bytes();
      if (bytes.byteLength < 1024 || bytes.byteLength > maxBytes) return null;

      const sniffed = sniffMediaMime(bytes, rawMime, mediaType);
      if (!sniffed) return null;

      return {
        kind: 'upload',
        bytes,
        filename: `media.${sniffed.ext}`,
        mimeType: sniffed.mime,
      };
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // Manual Review Workflow: List, Approve, Edit, Reject, Delete, Recover, Retry
  // ---------------------------------------------------------------------------

  async listChannelPosts(
    actorId: number,
    channelId: number,
    filter: PostListFilter = 'pending',
    page = 1,
    pageSize = 6,
  ): Promise<{
    channel: Channel;
    page: PageResult<ChannelPost>;
    counts: Record<PostListFilter, number>;
  }> {
    const channel = await this.assertChannelAccess(actorId, channelId);
    const [list, counts] = await Promise.all([
      this.posts.listByChannel(channel.id, filter, page, pageSize),
      this.posts.countByChannel(channel.id),
    ]);
    return { channel, page: list, counts };
  }

  async getPostForActor(
    actorId: number,
    postId: number,
  ): Promise<{ post: ChannelPost; channel: Channel }> {
    const post = await this.posts.getById(postId);
    if (!post) throw new DomainError('NOT_FOUND', `Post #${postId} not found.`);
    const channel = await this.assertChannelAccess(actorId, post.channelId);
    return { post, channel };
  }

  async approvePost(
    actorId: number,
    postId: number,
    opts?: { publishNow?: boolean },
  ): Promise<PublishPostResult | { status: 'scheduled'; post: ChannelPost; scheduledFor: number }> {
    const { post, channel } = await this.getPostForActor(actorId, postId);
    if (post.status === 'published') {
      throw new DomainError('CONFLICT', 'This post has already been published.');
    }

    if (opts?.publishNow) {
      return this.publishPost(post.id, { manual: true, actorId, allowUncertain: false });
    }

    const scheduledFor = computeNextPublishTime(
      this.clock.now(),
      channel.timezone,
      channel.quietHoursStart,
      channel.quietHoursEnd,
    );
    const updated = (await this.posts.approveAndSchedule(post.id, scheduledFor, actorId))!;
    await this.items.setStatus(post.contentItemId, 'scheduled');
    await this.enqueuePublishJob(post.id, channel.id, scheduledFor);
    await this.audit.record({
      actorId,
      action: 'post.approved',
      targetType: 'post',
      targetId: String(post.id),
      details: { channelId: channel.id, scheduledFor },
    });
    return { status: 'scheduled', post: updated, scheduledFor };
  }

  async editPostBody(actorId: number, postId: number, newBodyHtml: string): Promise<ChannelPost> {
    const { post, channel } = await this.getPostForActor(actorId, postId);
    if (post.status === 'published') {
      throw new DomainError('CONFLICT', 'Published posts cannot be edited in the review queue.');
    }
    const trimmed = newBodyHtml.trim();
    if (!trimmed) {
      throw new DomainError('VALIDATION', 'Post body cannot be empty.');
    }
    const htmlCheck = validateTelegramHtml(trimmed, 3500);
    if (!htmlCheck.valid) {
      throw new DomainError('VALIDATION', `Invalid Telegram HTML: ${htmlCheck.error}`);
    }

    const assembled = assembleTelegramPost({
      title: post.title,
      bodyHtml: trimmed,
      hashtags: post.hashtags,
      sourceUrl: post.sourceUrl,
      language: channel.language,
      config: channel.contentConfig,
      mediaType: post.mediaType,
      mediaUrl: post.mediaUrl,
    });
    const updated = (await this.posts.updateContent(post.id, {
      bodyHtml: assembled.bodyHtml,
      renderedHtml: assembled.renderedHtml,
      mediaType: assembled.mediaType,
      mediaUrl: assembled.mediaUrl,
      hashtags: assembled.hashtags,
    }))!;

    await this.audit.record({
      actorId,
      action: 'post.edited',
      targetType: 'post',
      targetId: String(post.id),
      details: { channelId: channel.id },
    });
    return updated;
  }

  async rejectPost(actorId: number, postId: number, reason?: string): Promise<ChannelPost> {
    const { post, channel } = await this.getPostForActor(actorId, postId);
    if (post.status === 'published') {
      throw new DomainError('CONFLICT', 'Cannot reject an already published post.');
    }
    const updated = (await this.posts.reject(post.id, actorId, reason))!;
    await this.items.setStatus(post.contentItemId, 'rejected');
    await this.audit.record({
      actorId,
      action: 'post.rejected',
      targetType: 'post',
      targetId: String(post.id),
      details: { channelId: channel.id, reason: reason ?? null },
    });
    return updated;
  }

  async deletePost(actorId: number, postId: number): Promise<ChannelPost> {
    const { post, channel } = await this.getPostForActor(actorId, postId);
    const updated = (await this.posts.softDelete(post.id))!;
    if (this.articles) {
      await this.articles.deactivateForPost(post.id).catch(() => undefined);
    }
    await this.audit.record({
      actorId,
      action: 'post.deleted',
      targetType: 'post',
      targetId: String(post.id),
      details: { channelId: channel.id, previousStatus: post.status },
    });
    return updated;
  }

  async recoverPost(actorId: number, postId: number): Promise<ChannelPost> {
    const { post, channel } = await this.getPostForActor(actorId, postId);
    const recovered = await this.posts.recoverToReview(post.id);
    if (!recovered) {
      throw new DomainError(
        'CONFLICT',
        `Post #${postId} cannot be recovered from status "${post.status}".`,
      );
    }
    await this.items.setStatus(post.contentItemId, 'pending_review');
    await this.audit.record({
      actorId,
      action: 'post.recovered',
      targetType: 'post',
      targetId: String(post.id),
      details: { channelId: channel.id, fromStatus: post.status },
    });
    return recovered;
  }

  async retryPost(actorId: number, postId: number): Promise<PublishPostResult> {
    const { post } = await this.getPostForActor(actorId, postId);
    if (post.status !== 'failed' && post.status !== 'uncertain') {
      throw new DomainError('CONFLICT', 'Only failed or uncertain posts can be retried.');
    }
    return this.publishPost(post.id, {
      manual: true,
      actorId,
      allowUncertain: post.status === 'uncertain',
    });
  }

  // ---------------------------------------------------------------------------
  // End-to-End Dry-Run Test & 5-Stage Independent Channel/AI Diagnostic
  // ---------------------------------------------------------------------------

  async runEndToEndTest(actorId: number, channelId: number): Promise<EndToEndTestResult> {
    const channel = await this.assertChannelAccess(actorId, channelId);
    const started = Date.now();

    let sourceName = 'Discovered Item';
    let sampleItem: Pick<
      ContentItem,
      'title' | 'bodyText' | 'summary' | 'canonicalUrl' | 'author' | 'tags' | 'media'
    > | null = null;

    // Prefer live dry-run sample from the channel's first active source; fall back to latest discovered item
    const srcPage = await this.sources.listByChannel(channel.id, 1, 5);
    const activeSrc = srcPage.items.find((s) => s.isActive) ?? srcPage.items[0];
    if (activeSrc) {
      try {
        const testRes = await this.sourceService.testSource(actorId, activeSrc.id, {
          maxFullArticleFetches: 1,
        });
        if (testRes.samples.length > 0) {
          const s = testRes.samples.find((x) => !x.isDuplicate) ?? testRes.samples[0]!;
          sourceName = activeSrc.name;
          sampleItem = {
            title: s.title,
            bodyText: s.fullBodyText || s.bodyPreview,
            summary: s.bodyPreview,
            canonicalUrl: s.url,
            author: null,
            tags: [],
            media: s.media ?? [],
          };
        }
      } catch {
        // fall through to latest stored item if live fetch fails
      }
    }

    if (!sampleItem) {
      const latest = await this.items.getLatestByChannel(channel.id);
      if (latest) {
        sampleItem = latest;
        sourceName = `Stored Item #${latest.id}`;
      }
    }

    if (!sampleItem) {
      throw new DomainError(
        'CONFLICT',
        'Add at least one content source or poll an item before running an End-to-End test.',
      );
    }

    const cfg = channel.contentConfig;
    const blockedKeyword = findBlockedKeyword(
      `${sampleItem.title}\n${sampleItem.bodyText}`,
      cfg.blockedKeywords,
    );
    if (blockedKeyword) {
      return {
        channel,
        sourceName,
        originalTitle: sampleItem.title,
        renderedHtml: assembleTelegramPost({
          title: sampleItem.title,
          bodyHtml: sampleItem.bodyText,
          hashtags: [],
          sourceUrl: sampleItem.canonicalUrl,
          language: channel.language,
          config: cfg,
          mediaType: null,
          mediaUrl: null,
        }).renderedHtml,
        category: 'Blocked',
        relevanceScore: 0,
        minRelevanceScore: cfg.minRelevanceScore,
        isAd: false,
        adReason: null,
        blockedKeyword,
        wouldPublish: false,
        mediaType: null,
        aiModel: null,
        latencyMs: Math.max(1, Date.now() - started),
      };
    }

    const prompt = buildProcessingPrompt(channel, sampleItem);
    const { data, execution } = await this.ai.completeJson(
      {
        channelId: channel.id,
        userId: actorId,
        operation: 'test',
        role: 'default',
        systemPrompt: prompt.systemPrompt,
        messages: prompt.messages,
        temperature: 0.4,
        maxTokens: 2400,
        enforceQuota: false,
      },
      validateProcessedOutput,
    );

    const mediaPick = selectPostMedia(sampleItem.media, cfg.mediaMode);
    const assembled = assembleTelegramPost({
      title: data.title,
      bodyHtml: data.body,
      hashtags: data.hashtags,
      sourceUrl: sampleItem.canonicalUrl,
      language: channel.language,
      config: cfg,
      mediaType: mediaPick.mediaType,
      mediaUrl: mediaPick.mediaUrl,
    });

    const wouldPublish =
      !(cfg.adFilterEnabled && data.isAd) && data.relevanceScore >= cfg.minRelevanceScore;

    await this.audit.record({
      actorId,
      action: 'pipeline.e2e_tested',
      targetType: 'channel',
      targetId: String(channel.id),
      details: {
        model: execution.model,
        relevanceScore: data.relevanceScore,
        isAd: data.isAd,
        wouldPublish,
      },
    });

    return {
      channel,
      sourceName,
      originalTitle: sampleItem.title,
      renderedHtml: assembled.renderedHtml,
      category: data.category,
      relevanceScore: data.relevanceScore,
      minRelevanceScore: cfg.minRelevanceScore,
      isAd: data.isAd,
      adReason: data.adReason,
      blockedKeyword: null,
      wouldPublish,
      mediaType: assembled.mediaType,
      aiModel: execution.model,
      latencyMs: Math.max(1, Date.now() - started),
    };
  }

  /**
   * Complete 5-stage independent diagnostic workflow for a channel:
   * 1. Channel configuration & live Telegram bot publishing permissions.
   * 2. AI provider & default model readiness.
   * 3. Content source extraction (or built-in sample if no sources added yet — NEVER silently swallows errors!).
   * 4. Live AI generation + Telegram HTML formatting validation (channel caption + deep article).
   * 5. Optional live test post delivery to the channel (`opts.sendTestPost`) with media & inline "More" link.
   */
  async runChannelDiagnostic(
    actorId: number,
    channelId: number,
    opts?: {
      sendTestPost?: boolean;
      onProgress?: (ev: DiagnosticProgressEvent) => Promise<void> | void;
    },
  ): Promise<ChannelDiagnosticResult> {
    const channel = await this.assertChannelAccess(actorId, channelId);
    const totalStarted = Date.now();
    const stages: DiagnosticStageResult[] = [];
    const technicalDetails: string[] = [];

    const emit = async (ev: DiagnosticProgressEvent) => {
      if (!opts?.onProgress) return;
      try {
        await opts.onProgress(ev);
      } catch {
        // Progress reporting must never abort diagnostic execution
      }
    };

    let canPublishToChannel = channel.botCanPost && channel.status !== 'archived';
    let liveChannelUsername = channel.username;

    // Stage 1: Live Telegram Channel & Bot Permissions
    await emit({ stage: 'channel_permissions', phase: 'running', percent: 10 });
    const permStarted = Date.now();
    try {
      const botInfo = await this.getBotInfo();
      const chat = await this.api.call('getChat', { chat_id: channel.telegramChatId });
      if ('username' in chat && typeof chat.username === 'string' && chat.username.trim()) {
        liveChannelUsername = chat.username.trim();
      }
      if (!botInfo) {
        if (!channel.botCanPost) {
          canPublishToChannel = false;
          stages.push({
            key: 'channel_permissions',
            status: 'fail',
            code: 'missing_publish_permissions',
            detail: 'Bot lacks Post Messages permission.',
            latencyMs: Math.max(1, Date.now() - permStarted),
          });
        } else {
          stages.push({
            key: 'channel_permissions',
            status: channel.status === 'paused' ? 'warn' : 'ok',
            code: channel.status === 'paused' ? 'channel_paused' : undefined,
            latencyMs: Math.max(1, Date.now() - permStarted),
          });
        }
      } else {
        const member = await this.api.call('getChatMember', {
          chat_id: channel.telegramChatId,
          user_id: botInfo.id,
        });
        const isAdmin = member.status === 'administrator' || member.status === 'creator';
        const canPost =
          member.status === 'creator' ||
          (member.status === 'administrator' && member.can_post_messages === true);
        if (!isAdmin) {
          canPublishToChannel = false;
          stages.push({
            key: 'channel_permissions',
            status: 'fail',
            code: 'missing_bot_permissions',
            detail: `Bot status in channel is "${member.status}" (must be administrator).`,
            latencyMs: Math.max(1, Date.now() - permStarted),
          });
          technicalDetails.push(`Telegram bot member status: ${member.status}`);
        } else if (!canPost) {
          canPublishToChannel = false;
          stages.push({
            key: 'channel_permissions',
            status: 'fail',
            code: 'missing_publish_permissions',
            detail: 'Bot is admin but lacks "Post Messages" permission.',
            latencyMs: Math.max(1, Date.now() - permStarted),
          });
          technicalDetails.push('Telegram administrator missing can_post_messages=true');
        } else if (channel.status === 'paused') {
          canPublishToChannel = true;
          stages.push({
            key: 'channel_permissions',
            status: 'warn',
            code: 'channel_paused',
            detail: 'Bot permissions OK, channel automation is currently paused.',
            latencyMs: Math.max(1, Date.now() - permStarted),
          });
        } else {
          canPublishToChannel = true;
          stages.push({
            key: 'channel_permissions',
            status: 'ok',
            latencyMs: Math.max(1, Date.now() - permStarted),
          });
        }
      }
    } catch (err) {
      const elapsed = Math.max(1, Date.now() - permStarted);
      if (err instanceof TelegramApiError) {
        canPublishToChannel = false;
        const code: DiagnosticFailureCode =
          err.code === 403 ? 'missing_bot_permissions' : 'incorrect_channel_config';
        stages.push({
          key: 'channel_permissions',
          status: 'fail',
          code,
          detail: `Telegram ${err.code}: ${err.description}`,
          latencyMs: elapsed,
        });
        technicalDetails.push(`getChat/getChatMember error: HTTP ${err.code} ${err.description}`);
      } else {
        // Non-TelegramApiError (e.g., offline test stub without getChat): fall back to stored botCanPost
        if (!channel.botCanPost) {
          canPublishToChannel = false;
          stages.push({
            key: 'channel_permissions',
            status: 'fail',
            code: 'missing_publish_permissions',
            detail: channel.permissionError ?? 'Bot lacks Post Messages permission.',
            latencyMs: elapsed,
          });
        } else {
          stages.push({
            key: 'channel_permissions',
            status: channel.status === 'paused' ? 'warn' : 'ok',
            code: channel.status === 'paused' ? 'channel_paused' : undefined,
            latencyMs: elapsed,
          });
        }
      }
    }
    const permStage = stages[stages.length - 1]!;
    await emit({
      stage: 'channel_permissions',
      phase: 'done',
      status: permStage.status,
      percent: 20,
      detail: permStage.detail,
    });

    // Stage 2: AI Provider & Model Readiness
    await emit({ stage: 'ai_connection', phase: 'running', percent: 25 });
    const readiness = await this.ai.inspectChannelAiReadiness(channel.id);
    if (!readiness.ready) {
      const code: DiagnosticFailureCode =
        readiness.reason === 'no_model'
          ? 'no_ai_model'
          : readiness.reason === 'circuit_open'
            ? 'provider_circuit_open'
            : 'no_ai_provider';
      stages.push({
        key: 'ai_connection',
        status: 'fail',
        code,
        detail: readiness.lastError ?? readiness.reason,
      });
      technicalDetails.push(
        `AI readiness: ${readiness.reason ?? 'not_ready'}${readiness.provider ? ` (${readiness.provider.name})` : ''}`,
      );
    } else {
      stages.push({
        key: 'ai_connection',
        status: 'ok',
        detail: `${readiness.provider!.name} · ${readiness.model!.modelId}`,
      });
      technicalDetails.push(
        `AI candidate: ${readiness.provider!.name} [${readiness.provider!.adapter}] / ${readiness.model!.modelId}`,
      );
    }
    const aiReadyStage = stages[stages.length - 1]!;
    await emit({
      stage: 'ai_connection',
      phase: 'done',
      status: aiReadyStage.status,
      percent: 40,
      detail: aiReadyStage.detail,
    });

    // Stage 3: Content Source Extraction (NEVER silently swallow errors!)
    await emit({ stage: 'content_extraction', phase: 'running', percent: 45 });
    let sourceName = '';
    let usedSyntheticSample = false;
    let sampleItem: Pick<
      ContentItem,
      'title' | 'bodyText' | 'summary' | 'canonicalUrl' | 'author' | 'tags' | 'media'
    > | null = null;

    const srcPage = await this.sources.listByChannel(channel.id, 1, 5);
    const activeSrc = srcPage.items.find((s) => s.isActive) ?? srcPage.items[0];
    if (activeSrc) {
      const srcStarted = Date.now();
      sourceName = activeSrc.name;
      try {
        const testRes = await this.sourceService.testSource(actorId, activeSrc.id, {
          maxFullArticleFetches: 1,
        });
        if (testRes.samples.length > 0) {
          const s = testRes.samples.find((x) => !x.isDuplicate) ?? testRes.samples[0]!;
          sampleItem = {
            title: s.title,
            bodyText: s.fullBodyText || s.bodyPreview,
            summary: s.bodyPreview,
            canonicalUrl: s.url,
            author: null,
            tags: [],
            media: s.media ?? [],
          };
          stages.push({
            key: 'content_extraction',
            status: 'ok',
            detail: `${activeSrc.name} (${testRes.foundCount})`,
            latencyMs: testRes.elapsedMs,
          });
          technicalDetails.push(
            `Source "${activeSrc.name}": HTTP ${testRes.httpStatus}, extracted ${testRes.foundCount} items, media=${sampleItem.media.length} in ${testRes.elapsedMs}ms`,
          );
        } else {
          stages.push({
            key: 'content_extraction',
            status: 'fail',
            code: 'content_extraction_failed',
            detail: `${activeSrc.name}: 0 items extracted (HTTP ${testRes.httpStatus})`,
            latencyMs: testRes.elapsedMs,
          });
          technicalDetails.push(
            `Source "${activeSrc.name}" returned HTTP ${testRes.httpStatus} with 0 parseable items`,
          );
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        stages.push({
          key: 'content_extraction',
          status: 'fail',
          code: 'content_extraction_failed',
          detail: `${activeSrc.name}: ${errMsg.slice(0, 160)}`,
          latencyMs: Math.max(1, Date.now() - srcStarted),
        });
        technicalDetails.push(`Source "${activeSrc.name}" fetch/extract failed: ${errMsg}`);
      }
    }

    if (!sampleItem) {
      const latest = await this.items.getLatestByChannel(channel.id);
      if (latest) {
        sampleItem = latest;
        if (!sourceName) sourceName = `Stored Item #${latest.id}`;
        if (!activeSrc) {
          stages.push({
            key: 'content_extraction',
            status: 'ok',
            detail: sourceName,
          });
        }
      } else {
        usedSyntheticSample = true;
        sampleItem = buildSyntheticDiagnosticSample(channel);
        if (!sourceName) {
          sourceName = isPersianLanguage(channel.language)
            ? 'نمونه آزمایشی داخلی'
            : 'Built-in Diagnostic Sample';
        }
        if (!activeSrc) {
          stages.push({
            key: 'content_extraction',
            status: 'skipped',
            detail: sourceName,
          });
        }
      }
    }
    const extStage = stages[stages.length - 1]!;
    await emit({
      stage: 'content_extraction',
      phase: 'done',
      status: extStage.status,
      percent: 60,
      detail: extStage.detail,
    });

    // Stage 4: Live AI Generation & Telegram Formatting Validation
    await emit({ stage: 'ai_generation', phase: 'running', percent: 65 });
    let generatedTitle: string | null = null;
    let generatedBodyHtml: string | null = null;
    let generatedHashtags: string[] = [];
    let generatedDeepHtml: string | null = null;
    let renderedHtml: string | null = null;
    let postPreviewSnippet: string | null = null;
    let mediaType: 'photo' | 'video' | null = null;
    let mediaUrl: string | null = null;
    let aiProviderName: string | null = readiness.provider?.name ?? null;
    let aiModelId: string | null = readiness.model?.modelId ?? null;
    let relevanceScore: number | null = null;
    let isAd: boolean | null = null;
    let blockedKeyword: string | null = null;
    let wouldPublish = false;

    const cfg = channel.contentConfig;
    if (readiness.ready && sampleItem) {
      blockedKeyword = findBlockedKeyword(
        `${sampleItem.title}\n${sampleItem.bodyText}`,
        cfg.blockedKeywords,
      );
      if (blockedKeyword) {
        stages.push({
          key: 'ai_generation',
          status: 'warn',
          detail: `Blocked keyword matched: "${blockedKeyword}"`,
        });
        const assembled = assembleTelegramPost({
          title: sampleItem.title,
          bodyHtml: sampleItem.bodyText,
          hashtags: [],
          sourceUrl: sampleItem.canonicalUrl,
          language: channel.language,
          config: cfg,
          mediaType: null,
          mediaUrl: null,
        });
        generatedTitle = sampleItem.title;
        generatedBodyHtml = assembled.bodyHtml;
        renderedHtml = assembled.renderedHtml;
        postPreviewSnippet = extractPlainSnippet(renderedHtml);
        stages.push({ key: 'formatting', status: 'ok' });
      } else {
        const aiStarted = Date.now();
        try {
          const prompt = buildProcessingPrompt(channel, sampleItem);
          const { data, execution } = await this.ai.completeJson(
            {
              channelId: channel.id,
              userId: actorId,
              operation: 'test',
              role: 'default',
              systemPrompt: prompt.systemPrompt,
              messages: prompt.messages,
              temperature: 0.4,
              maxTokens: 2400,
              enforceQuota: false,
              maxProviderRetries: 0,
              timeoutMs: 20_000,
            },
            validateProcessedOutput,
          );
          aiProviderName = execution.providerName;
          aiModelId = execution.model;
          relevanceScore = data.relevanceScore;
          isAd = data.isAd;
          generatedTitle = data.title;
          generatedHashtags = data.hashtags;
          stages.push({
            key: 'ai_generation',
            status: 'ok',
            detail: `${execution.providerName} · ${execution.model} (${execution.latencyMs}ms)`,
            latencyMs: execution.latencyMs,
          });
          technicalDetails.push(
            `AI completion OK: ${execution.providerName}/${execution.model} (${execution.promptTokens}+${execution.completionTokens} tok, ${execution.latencyMs}ms)`,
          );

          // Formatting validation stage
          await emit({ stage: 'formatting', phase: 'running', percent: 78 });
          try {
            const mediaPick = selectPostMedia(sampleItem.media, cfg.mediaMode);
            const assembled = assembleTelegramPost({
              title: data.title,
              bodyHtml: data.body,
              hashtags: data.hashtags,
              sourceUrl: sampleItem.canonicalUrl,
              language: channel.language,
              config: cfg,
              mediaType: mediaPick.mediaType,
              mediaUrl: mediaPick.mediaUrl,
            });
            const htmlLimit = assembled.mediaType ? 1024 : 4096;
            const htmlCheck = validateTelegramHtml(assembled.renderedHtml, htmlLimit);
            if (!htmlCheck.valid) {
              stages.push({
                key: 'formatting',
                status: 'fail',
                code: 'formatting_error',
                detail: htmlCheck.error ?? 'Invalid Telegram HTML output',
              });
              technicalDetails.push(`Formatting error: ${htmlCheck.error}`);
            } else {
              generatedBodyHtml = assembled.bodyHtml;
              generatedDeepHtml = formatDeepArticleHtml({
                title: data.title,
                deepArticleHtml: data.deepArticle,
                channelBodyHtml: assembled.bodyHtml,
                summary: data.summary,
                category: data.category,
                rawSourceText: sampleItem.bodyText,
                language: channel.language,
              });
              renderedHtml = assembled.renderedHtml;
              mediaType = assembled.mediaType;
              mediaUrl = assembled.mediaUrl;
              postPreviewSnippet = extractPlainSnippet(renderedHtml);
              wouldPublish =
                !(cfg.adFilterEnabled && data.isAd) && data.relevanceScore >= cfg.minRelevanceScore;
              stages.push({
                key: 'formatting',
                status: 'ok',
                detail: `${assembled.renderedHtml.length} chars${mediaType ? ` + ${mediaType}` : ''}`,
              });
            }
          } catch (fmtErr) {
            const msg = fmtErr instanceof Error ? fmtErr.message : String(fmtErr);
            stages.push({
              key: 'formatting',
              status: 'fail',
              code: 'formatting_error',
              detail: msg.slice(0, 160),
            });
            technicalDetails.push(`Formatter exception: ${msg}`);
          }
        } catch (err) {
          const elapsed = Math.max(1, Date.now() - aiStarted);
          const failureCode = mapAiErrorToDiagnosticCode(err);
          const dErr = err instanceof DomainError ? err : null;
          const summary =
            dErr && typeof dErr.details?.attemptsSummary === 'string'
              ? dErr.details.attemptsSummary
              : dErr && typeof dErr.details?.rawError === 'string'
                ? dErr.details.rawError
                : err instanceof Error
                  ? err.message
                  : String(err);
          const provTag =
            dErr && typeof dErr.details?.providerName === 'string'
              ? `${dErr.details.providerName}${typeof dErr.details?.modelId === 'string' ? `/${dErr.details.modelId}` : ''}`
              : null;
          const displayDetail =
            provTag && !summary.includes(provTag) ? `${provTag}: ${summary}` : summary;
          stages.push({
            key: 'ai_generation',
            status: 'fail',
            code: failureCode,
            detail: displayDetail.slice(0, 260),
            latencyMs: elapsed,
          });
          technicalDetails.push(`AI error [${failureCode}]: ${displayDetail}`);
          stages.push({ key: 'formatting', status: 'skipped' });
        }
      }
    } else {
      stages.push({ key: 'ai_generation', status: 'skipped' });
      stages.push({ key: 'formatting', status: 'skipped' });
    }
    const fmtStage = stages[stages.length - 1]!;
    await emit({
      stage: 'formatting',
      phase: 'done',
      status: fmtStage.status,
      percent: opts?.sendTestPost ? 85 : 100,
      detail: fmtStage.detail,
    });

    // Stage 5: Optional Live Test Post to Telegram Channel (with media + inline "بیشتر / More" link!)
    let testMessageId: number | null = null;
    let testPostUrl: string | null = null;
    let deepArticleUrl: string | null = null;
    if (opts?.sendTestPost) {
      await emit({ stage: 'telegram_publish', phase: 'running', percent: 90 });
      if (!renderedHtml) {
        stages.push({
          key: 'telegram_publish',
          status: 'skipped',
          detail: 'Skipped because no formatted test post was generated.',
        });
      } else if (!canPublishToChannel) {
        stages.push({
          key: 'telegram_publish',
          status: 'fail',
          code: 'missing_publish_permissions',
          detail: 'Cannot send test post: bot lacks publishing permission.',
        });
      } else {
        const pubStarted = Date.now();
        let diagArticleToken: string | null = null;
        let finalRendered = renderedHtml;
        if (this.articles && cfg.continueReadingEnabled && generatedBodyHtml && generatedTitle) {
          const botInfo = await this.getBotInfo();
          if (botInfo?.username) {
            diagArticleToken = this.articles.generateToken();
            deepArticleUrl = this.articles.buildDeepLinkUrl(botInfo.username, diagArticleToken);
            finalRendered = assembleTelegramPost({
              title: generatedTitle,
              bodyHtml: generatedBodyHtml,
              hashtags: generatedHashtags,
              sourceUrl: sampleItem?.canonicalUrl ?? null,
              language: channel.language,
              config: cfg,
              mediaType,
              mediaUrl,
              continueReadingUrl: deepArticleUrl,
            }).renderedHtml;
            renderedHtml = finalRendered;
          }
        }
        const fallbackCandidates = selectPostMediaCandidates(
          sampleItem?.media ?? [],
          cfg.mediaMode,
        ).filter((c) => c.mediaUrl !== mediaUrl);
        try {
          const sent = await this.sendPostPayloadToTelegram(channel, {
            renderedHtml: finalRendered,
            mediaType,
            mediaUrl,
            fallbackCandidates,
            sourceUrl: sampleItem?.canonicalUrl ?? null,
            logContext: { channelId: channel.id, diagnostic: true },
          });
          testMessageId = sent.messageId;
          const observedUser = sent.chatUsername ?? liveChannelUsername;
          testPostUrl = buildTelegramPostUrl(channel.telegramChatId, sent.messageId, observedUser);

          // Persist deep-link article for diagnostic test post using negative channel ID sentinel
          if (this.articles && diagArticleToken && generatedDeepHtml && generatedTitle) {
            await this.articles
              .savePublishedArticleLink({
                token: diagArticleToken,
                postId: -channel.id,
                channel,
                telegramMessageId: sent.messageId,
                observedChannelUsername: observedUser,
                title: generatedTitle,
                fullBodyHtml: generatedDeepHtml,
                sourceUrl: sampleItem?.canonicalUrl ?? null,
                mediaType,
                mediaUrl,
              })
              .catch((linkErr) => {
                this.logger.warn('pipeline.diagnostic_article_link_failed', {
                  channelId: channel.id,
                  error: linkErr instanceof Error ? linkErr.message : String(linkErr),
                });
              });
          }

          stages.push({
            key: 'telegram_publish',
            status: 'ok',
            detail: `Message #${sent.messageId}`,
            latencyMs: Math.max(1, Date.now() - pubStarted),
          });
          technicalDetails.push(`Live test message sent: message_id=${sent.messageId}`);
        } catch (err) {
          const elapsed = Math.max(1, Date.now() - pubStarted);
          if (err instanceof TelegramApiError) {
            const code: DiagnosticFailureCode =
              err.code === 403 ? 'missing_publish_permissions' : 'telegram_api_error';
            stages.push({
              key: 'telegram_publish',
              status: 'fail',
              code,
              detail: `Telegram ${err.code}: ${err.description}`,
              latencyMs: elapsed,
            });
            technicalDetails.push(`sendMessage error: HTTP ${err.code} ${err.description}`);
          } else {
            const msg = err instanceof Error ? err.message : String(err);
            stages.push({
              key: 'telegram_publish',
              status: 'fail',
              code: 'telegram_api_error',
              detail: msg.slice(0, 180),
              latencyMs: elapsed,
            });
            technicalDetails.push(`sendMessage transport error: ${msg}`);
          }
        }
      }
      const pubStage = stages[stages.length - 1]!;
      await emit({
        stage: 'telegram_publish',
        phase: 'done',
        status: pubStage.status,
        percent: 100,
        detail: pubStage.detail,
      });
    }

    const ok = stages.every((s) => s.status !== 'fail');
    const totalLatencyMs = Math.max(1, Date.now() - totalStarted);

    await this.audit.record({
      actorId,
      action: opts?.sendTestPost ? 'pipeline.diagnostic_live_sent' : 'pipeline.diagnostic_run',
      targetType: 'channel',
      targetId: String(channel.id),
      details: {
        ok,
        failedStages: stages.filter((s) => s.status === 'fail').map((s) => s.code ?? s.key),
        model: aiModelId,
        testMessageId,
      },
    });

    return {
      ok,
      channel,
      stages,
      sourceName,
      usedSyntheticSample,
      title: generatedTitle,
      renderedHtml,
      postPreviewSnippet,
      mediaType,
      mediaUrl,
      deepArticleUrl,
      aiProviderName,
      aiModelId,
      relevanceScore,
      isAd,
      blockedKeyword,
      wouldPublish,
      testMessageId,
      testPostUrl,
      totalLatencyMs,
      technicalDetails,
    };
  }

  /** Delete a live diagnostic test post from a channel cleanly. */
  async deleteDiagnosticTestPost(
    actorId: number,
    channelId: number,
    telegramMessageId: number,
  ): Promise<boolean> {
    const channel = await this.assertChannelAccess(actorId, channelId);
    try {
      await this.api.call('deleteMessage', {
        chat_id: channel.telegramChatId,
        message_id: telegramMessageId,
      });
      if (this.articles) {
        await this.articles.deactivateForPost(-channel.id).catch(() => undefined);
      }
      return true;
    } catch (err) {
      this.logger.warn('pipeline.diagnostic_delete_failed', {
        channelId: channel.id,
        telegramMessageId,
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // Durable Background Scheduler (Processing + Due Publications)
  // ---------------------------------------------------------------------------

  async enqueuePendingPipelineJobs(
    limit = 20,
  ): Promise<{ processJobs: number; publishJobs: number }> {
    if (!(await this.platformSettings.isGlobalAutomationEnabled())) {
      return { processJobs: 0, publishJobs: 0 };
    }

    // Recover any item whose serverless worker timed out mid-AI so it does not stay stuck for an hour
    await this.items.resetStuckProcessing(300);

    const [pendingItems, duePosts] = await Promise.all([
      this.items.listPendingForProcessing(limit),
      this.posts.listDueForPublish(limit),
    ]);

    const procBucket = Math.floor(this.clock.now() / 600);
    let processJobs = 0;
    for (const item of pendingItems) {
      const id = await this.jobs.enqueue(
        'item.process',
        { itemId: item.id },
        {
          priority: 120,
          maxAttempts: 2,
          idempotencyKey: `item_proc:${item.id}:${procBucket}`,
          concurrencyKey: `channel:${item.channelId}`,
        },
      );
      if (id !== null) processJobs++;
    }

    let publishJobs = 0;
    for (const post of duePosts) {
      const id = await this.enqueuePublishJob(
        post.id,
        post.channelId,
        post.scheduledFor ?? this.clock.now(),
      );
      if (id !== null) publishJobs++;
    }

    return { processJobs, publishJobs };
  }

  private async enqueuePublishJob(
    postId: number,
    channelId: number,
    runAt: number,
  ): Promise<number | null> {
    return this.jobs.enqueue(
      'post.publish',
      { postId },
      {
        priority: 80,
        runAt,
        maxAttempts: 1, // Never auto-retry ambiguous publish jobs; 429/quota reschedule explicitly
        idempotencyKey: `post_pub:${postId}:${runAt}`,
        concurrencyKey: `channel:${channelId}`,
      },
    );
  }

  private async getBotInfo(): Promise<{ id: number; username: string | null } | null> {
    if (this.botInfoCache) return this.botInfoCache;
    try {
      const me = await this.api.call('getMe');
      this.botInfoCache = { id: me.id, username: me.username ?? null };
      return this.botInfoCache;
    } catch {
      return null;
    }
  }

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
}

function sniffMediaMime(
  bytes: Uint8Array,
  headerMime: string,
  expectedType: 'photo' | 'video',
): { mime: string; ext: string } | null {
  if (bytes.byteLength < 12) return null;
  if (headerMime.includes('html') || headerMime.includes('xml') || headerMime.includes('svg')) {
    return null;
  }

  // Magic-byte sniffing for reliable Telegram media validation
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const isGif = bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46;
  const isWebp =
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50;
  const isMp4OrMov =
    bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
  const isWebm = bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;

  if (expectedType === 'photo') {
    if (isJpeg) return { mime: 'image/jpeg', ext: 'jpg' };
    if (isPng) return { mime: 'image/png', ext: 'png' };
    if (isWebp) return { mime: 'image/webp', ext: 'webp' };
    if (isGif) return { mime: 'image/gif', ext: 'gif' };
    if (headerMime === 'image/jpeg' || headerMime === 'image/jpg') {
      return { mime: 'image/jpeg', ext: 'jpg' };
    }
    if (headerMime === 'image/png') return { mime: 'image/png', ext: 'png' };
    if (headerMime === 'image/webp') return { mime: 'image/webp', ext: 'webp' };
    return null;
  }

  if (isMp4OrMov) return { mime: 'video/mp4', ext: 'mp4' };
  if (isWebm) return { mime: 'video/webm', ext: 'webm' };
  if (headerMime.startsWith('video/')) {
    const ext = headerMime.includes('webm')
      ? 'webm'
      : headerMime.includes('quicktime')
        ? 'mov'
        : 'mp4';
    return { mime: headerMime, ext };
  }
  return null;
}

function extractPlainSnippet(html: string, maxChars = 220): string {
  const plain = html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= maxChars) return plain;
  return `${plain.slice(0, maxChars - 1).trimEnd()}…`;
}

function buildSyntheticDiagnosticSample(
  channel: Channel,
): Pick<
  ContentItem,
  'title' | 'bodyText' | 'summary' | 'canonicalUrl' | 'author' | 'tags' | 'media'
> {
  const isFa = isPersianLanguage(channel.language);
  const topicHint =
    channel.contentConfig.topics.length > 0 ? channel.contentConfig.topics.join('، ') : '';
  if (isFa) {
    return {
      title: topicHint
        ? `گزارش آزمایشی درباره ${topicHint}`
        : 'راه‌اندازی موفق انتشار هوشمند کانال در OpenGenerate',
      bodyText:
        `این یک متن نمونه برای بررسی کامل اتصال هوش مصنوعی، قالب‌بندی تلگرام و آماده بودن کانال «${channel.title}» است. ` +
        `در انتشار واقعی، سیستم جدیدترین مطالب را از منابع شما دریافت، خلاصه‌سازی و با سبک اختصاصی کانال آماده می‌کند.` +
        (topicHint ? ` موضوعات اصلی کانال: ${topicHint}.` : ''),
      summary: 'متن آزمایشی بررسی سلامت اتصال هوش مصنوعی و کانال تلگرام.',
      canonicalUrl: null,
      author: null,
      tags: channel.contentConfig.topics.slice(0, 3),
      media: [],
    };
  }
  return {
    title: topicHint
      ? `Diagnostic sample update on ${topicHint}`
      : 'OpenGenerate Channel & AI Connectivity Verification',
    bodyText:
      `This is a diagnostic sample used to verify AI generation, Telegram HTML formatting, and channel readiness for "${channel.title}". ` +
      `During normal operation, OpenGenerate discovers fresh articles from your sources, processes them with AI, and formats them for your channel.` +
      (topicHint ? ` Configured topics: ${topicHint}.` : ''),
    summary: 'Diagnostic sample verifying AI and Telegram channel publishing readiness.',
    canonicalUrl: null,
    author: null,
    tags: channel.contentConfig.topics.slice(0, 3),
    media: [],
  };
}

function mapAiErrorToDiagnosticCode(err: unknown): DiagnosticFailureCode {
  if (err instanceof DomainError && err.details) {
    const kind = err.details.aiFailureKind;
    if (kind === 'invalid_api_key') return 'invalid_api_key';
    if (kind === 'unsupported_model') return 'unsupported_model';
    if (kind === 'rate_limited') return 'ai_rate_limited';
    if (kind === 'invalid_response') return 'invalid_ai_response';
    if (kind === 'connection_failed') return 'provider_connection_failed';
    if (kind === 'no_candidates') return 'no_ai_provider';
  }
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (
    msg.includes('401') ||
    msg.includes('403') ||
    msg.includes('auth') ||
    msg.includes('api key')
  ) {
    return 'invalid_api_key';
  }
  if (msg.includes('404') || msg.includes('model')) return 'unsupported_model';
  if (msg.includes('429') || msg.includes('rate limit')) return 'ai_rate_limited';
  if (msg.includes('json') || msg.includes('invalid')) return 'invalid_ai_response';
  if (msg.includes('timeout') || msg.includes('network') || msg.includes('fetch')) {
    return 'provider_connection_failed';
  }
  return 'ai_request_failed';
}
