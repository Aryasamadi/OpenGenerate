import { validateTelegramHtml } from '../i18n/html-validator.js';
import type { JobQueue } from '../jobs/queue.js';
import {
  assembleTelegramPost,
  findBlockedKeyword,
  selectPostMedia,
} from '../pipeline/formatter.js';
import { buildProcessingPrompt, validateProcessedOutput } from '../pipeline/prompts.js';
import {
  computeNextPublishTime,
  getLocalHourInTimezone,
  isWithinQuietHours,
  nextUtcMidnight,
} from '../pipeline/schedule.js';
import type { Clock, Logger } from '../ports.js';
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
import { type BotApi, TelegramApiError } from '../telegram/api.js';
import type { AiService } from './ai.js';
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

export class PipelineService {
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
  ) {}

  // ---------------------------------------------------------------------------
  // Stage 1: Content Processing (Pre-Filter -> AI -> Ad/Relevance -> Format -> Route)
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
    const prompt = buildProcessingPrompt(channel, item);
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
          maxTokens: 1400,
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

    // 3. Apply channel media & formatting rules
    const mediaPick = selectPostMedia(item.media, cfg.mediaMode);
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
    const rejectedForAd = cfg.adFilterEnabled && aiData.isAd;
    const rejectedForRel = aiData.relevanceScore < cfg.minRelevanceScore;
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
  }> {
    await this.assertChannelAccess(actorId, channelId);
    const pending = await this.items.listPendingByChannel(
      channelId,
      Math.min(10, Math.max(1, limit)),
    );
    let pendingReview = 0;
    let scheduled = 0;
    let rejected = 0;
    let errors = 0;
    for (const item of pending) {
      const res = await this.processItem(item.id, { manual: true, actorId });
      if (res.status === 'pending_review') pendingReview++;
      else if (res.status === 'scheduled') scheduled++;
      else if (res.status === 'rejected') rejected++;
      else if (res.status === 'error') errors++;
    }
    return {
      processed: pendingReview + scheduled + rejected,
      pendingReview,
      scheduled,
      rejected,
      errors,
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

    // Dispatch to Telegram Bot API
    try {
      const sentMessageId = await this.sendPostToTelegram(channel, claimed);
      const published = (await this.posts.markPublished(claimed.id, sentMessageId))!;
      await this.items.setStatus(claimed.contentItemId, 'published');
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
        },
      });
      return {
        status: 'published',
        postId: claimed.id,
        post: published,
        telegramMessageId: sentMessageId,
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

  private async sendPostToTelegram(channel: Channel, post: ChannelPost): Promise<number> {
    if (post.mediaType === 'photo' && post.mediaUrl) {
      try {
        const msg = await this.api.call('sendPhoto', {
          chat_id: channel.telegramChatId,
          photo: post.mediaUrl,
          caption: post.renderedHtml,
          parse_mode: 'HTML',
        });
        return msg.message_id;
      } catch (err) {
        // If remote image URL fails Telegram fetch (400), degrade cleanly to text message
        if (!(err instanceof TelegramApiError && err.code === 400)) throw err;
        this.logger.warn('pipeline.publish.photo_fallback_to_text', {
          postId: post.id,
          error: err.description,
        });
      }
    } else if (post.mediaType === 'video' && post.mediaUrl) {
      try {
        const msg = await this.api.call('sendVideo', {
          chat_id: channel.telegramChatId,
          video: post.mediaUrl,
          caption: post.renderedHtml,
          parse_mode: 'HTML',
        });
        return msg.message_id;
      } catch (err) {
        if (!(err instanceof TelegramApiError && err.code === 400)) throw err;
        this.logger.warn('pipeline.publish.video_fallback_to_text', {
          postId: post.id,
          error: err.description,
        });
      }
    }

    const sent = await this.api.call('sendMessage', {
      chat_id: channel.telegramChatId,
      text: post.renderedHtml,
      parse_mode: 'HTML',
    });
    return sent.message_id;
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
  // End-to-End Dry-Run Test (Source + AI + Channel Rules + Formatting)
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
        const testRes = await this.sourceService.testSource(actorId, activeSrc.id);
        if (testRes.samples.length > 0) {
          const s = testRes.samples[0]!;
          sourceName = activeSrc.name;
          sampleItem = {
            title: s.title,
            bodyText: s.bodyPreview,
            summary: s.bodyPreview,
            canonicalUrl: s.url,
            author: null,
            tags: [],
            media: [],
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
        maxTokens: 1200,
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

  // ---------------------------------------------------------------------------
  // Durable Background Scheduler (Processing + Due Publications)
  // ---------------------------------------------------------------------------

  async enqueuePendingPipelineJobs(
    limit = 20,
  ): Promise<{ processJobs: number; publishJobs: number }> {
    if (!(await this.platformSettings.isGlobalAutomationEnabled())) {
      return { processJobs: 0, publishJobs: 0 };
    }

    const [pendingItems, duePosts] = await Promise.all([
      this.items.listPendingForProcessing(limit),
      this.posts.listDueForPublish(limit),
    ]);

    let processJobs = 0;
    for (const item of pendingItems) {
      const id = await this.jobs.enqueue(
        'item.process',
        { itemId: item.id },
        {
          priority: 120,
          maxAttempts: 2,
          idempotencyKey: `item_proc:${item.id}`,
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
