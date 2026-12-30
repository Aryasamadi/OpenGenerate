import type { ChatMember, Message } from '@grammyjs/types';
import type { JobQueue } from '../jobs/queue.js';
import { JobRetryError } from '../jobs/runner.js';
import type { Clock, KvStore, Logger } from '../ports.js';
import {
  extractChannelForwardOrigin,
  extractQuestionText,
  formatAskerName,
  TELEGRAM_ANONYMOUS_ADMIN_ID,
  TELEGRAM_SERVICE_USER_ID,
} from '../qa/message-parser.js';
import { buildQaPrompt, sanitizeQaAnswerHtml } from '../qa/prompts.js';
import type { Channel, ChannelRepository } from '../storage/phase3-repositories.js';
import type { ContentItemRepository } from '../storage/phase4-repositories.js';
import type { ChannelPost, PostRepository } from '../storage/phase6-repositories.js';
import type {
  QaChannelStats,
  QaInteraction,
  QaInteractionRepository,
} from '../storage/phase7-repositories.js';
import type { AuditRepository, PageResult, UserRepository } from '../storage/repositories.js';
import { type BotApi, TelegramApiError } from '../telegram/api.js';
import type { AiService } from './ai.js';
import { DomainError } from './errors.js';
import type { PlanService, UserEntitlements } from './plans.js';
import type { PlatformSettingsService } from './platform-settings.js';

const FORWARD_CACHE_TTL_SEC = 30 * 86_400; // 30 days
const MAX_CHANNEL_QA_PER_MINUTE = 10;
const CHANNEL_BURST_TTL_SEC = 90;
const MAX_THREAD_HISTORY_TURNS = 3;

export interface QaIngressResult {
  status:
    | 'indexed_forward'
    | 'queued'
    | 'duplicate'
    | 'ignored'
    | 'rate_limited'
    | 'quota_exceeded';
  reason?: string;
  interactionId?: number;
}

export interface QaProcessResult {
  status: 'answered' | 'skipped' | 'failed' | 'quota_exceeded';
  interactionId?: number;
  botReplyMessageId?: number;
  reason?: string;
  error?: string;
}

export type DiscussionGroupErrorCode =
  | 'no_linked_group'
  | 'bot_identity_failed'
  | 'group_inaccessible'
  | 'bot_not_in_group'
  | 'bot_cannot_send'
  | 'group_check_failed';

export interface DiscussionGroupStatus {
  linked: boolean;
  linkedChatId: number | null;
  groupTitle: string | null;
  botInGroup: boolean;
  botIsAdmin: boolean;
  botCanSendMessages: boolean;
  error: string | null;
  errorCode?: DiscussionGroupErrorCode | null;
}

export interface ChannelQaDashboard {
  channel: Channel;
  entitlements: UserEntitlements;
  stats24h: QaChannelStats;
  stats7d: QaChannelStats;
}

export interface QaDryRunResult {
  postTitle: string;
  postId: number | null;
  question: string;
  answerHtml: string;
  model: string;
  providerName: string;
  latencyMs: number;
}

function forwardCacheKey(discussionChatId: number, groupMessageId: number): string {
  return `qa_fwd:${discussionChatId}:${groupMessageId}`;
}

function userCooldownKey(channelId: number, userId: number): string {
  return `qa_cd:${channelId}:${userId}`;
}

function channelBurstKey(channelId: number, minuteBucket: number): string {
  return `qa_grp:${channelId}:${minuteBucket}`;
}

function inspectGroupBotMember(member: ChatMember): {
  inGroup: boolean;
  isAdmin: boolean;
  canSend: boolean;
} {
  if (member.status === 'creator' || member.status === 'administrator') {
    return { inGroup: true, isAdmin: true, canSend: true };
  }
  if (member.status === 'member') {
    return { inGroup: true, isAdmin: false, canSend: true };
  }
  if (member.status === 'restricted') {
    return {
      inGroup: member.is_member === true,
      isAdmin: false,
      canSend: member.is_member === true && member.can_send_messages === true,
    };
  }
  return { inGroup: false, isAdmin: false, canSend: false };
}

export class QaService {
  private botInfoCache: { id: number; username: string | null } | null = null;

  constructor(
    private readonly qaRepo: QaInteractionRepository,
    private readonly channels: ChannelRepository,
    private readonly posts: PostRepository,
    private readonly contentItems: ContentItemRepository,
    private readonly users: UserRepository,
    private readonly audit: AuditRepository,
    private readonly jobs: JobQueue,
    private readonly kv: KvStore,
    private readonly api: BotApi,
    private readonly clock: Clock,
    private readonly logger: Logger,
    private readonly ai: AiService,
    private readonly plans: PlanService,
    private readonly platformSettings: PlatformSettingsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Discussion-Group Ingress (Fast, Non-Blocking, Webhook/tgcloud-Safe)
  // ---------------------------------------------------------------------------

  async handleGroupMessage(message: Message): Promise<QaIngressResult> {
    if (message.chat.type !== 'supergroup' && message.chat.type !== 'group') {
      return { status: 'ignored', reason: 'not_group' };
    }

    // 1. Capture automatic channel forwards to cache (groupMsgId -> channelMsgId),
    //    auto-sync linked_chat_id if needed, and NEVER reply to auto-forwards.
    if (message.is_automatic_forward === true) {
      const origin = extractChannelForwardOrigin(message);
      let channel = await this.channels.getByLinkedChatId(message.chat.id);
      if (!channel && origin) {
        const byOrigin = await this.channels.getByTelegramChatId(origin.channelChatId);
        if (
          byOrigin &&
          byOrigin.status !== 'archived' &&
          byOrigin.linkedChatId !== message.chat.id
        ) {
          channel =
            (await this.channels.updateLinkedChatId(byOrigin.id, message.chat.id)) ?? byOrigin;
        }
      }
      if (
        channel &&
        channel.status === 'active' &&
        origin &&
        origin.channelChatId === channel.telegramChatId &&
        origin.channelMessageId
      ) {
        await this.kv.set(
          forwardCacheKey(message.chat.id, message.message_id),
          { channelMessageId: origin.channelMessageId },
          FORWARD_CACHE_TTL_SEC,
        );
      }
      return { status: 'indexed_forward' };
    }

    // 2. Reject bots & Telegram system accounts (while permitting anonymous group admins).
    const isAnonymousGroupAdmin =
      message.from?.id === TELEGRAM_ANONYMOUS_ADMIN_ID &&
      message.sender_chat?.id === message.chat.id;
    if (
      !message.from ||
      (message.from.is_bot && !isAnonymousGroupAdmin) ||
      message.from.id === TELEGRAM_SERVICE_USER_ID
    ) {
      return { status: 'ignored', reason: 'not_human' };
    }

    const rawText = (message.text ?? message.caption ?? '').trim();
    if (!rawText) {
      return { status: 'ignored', reason: 'empty_message' };
    }

    // 3. Resolve linked channel and check global + channel configuration.
    let channel = await this.channels.getByLinkedChatId(message.chat.id);
    if (!channel && message.reply_to_message) {
      const replyOrigin = extractChannelForwardOrigin(message.reply_to_message);
      if (replyOrigin) {
        const byOrigin = await this.channels.getByTelegramChatId(replyOrigin.channelChatId);
        if (byOrigin && byOrigin.status !== 'archived') {
          channel =
            (await this.channels.updateLinkedChatId(byOrigin.id, message.chat.id)) ?? byOrigin;
        }
      }
    }
    if (!channel) {
      return { status: 'ignored', reason: 'unlinked_group' };
    }
    if (channel.status !== 'active') {
      return { status: 'ignored', reason: 'channel_inactive' };
    }
    if (!channel.contentConfig.qaEnabled) {
      return { status: 'ignored', reason: 'qa_disabled' };
    }
    if (!(await this.platformSettings.isGlobalAutomationEnabled())) {
      return { status: 'ignored', reason: 'global_automation_disabled' };
    }

    // 4. STRICT GROUP ADDRESSING RULE:
    //    Reply ONLY when (a) user replies directly to a bot message OR (b) user mentions OpenGenerate / @botUsername.
    //    Never reply to ordinary group chatter or unaddressed replies!
    const botInfo = await this.getBotInfo();
    const reply = message.reply_to_message ?? null;
    const prevBotInteraction = reply
      ? await this.qaRepo.getByBotReplyMessage(message.chat.id, reply.message_id)
      : null;
    const isReplyToBot =
      reply !== null &&
      ((botInfo !== null && reply.from?.id === botInfo.id) ||
        (prevBotInteraction !== null && prevBotInteraction.channelId === channel.id));

    const extracted = extractQuestionText(
      message,
      botInfo?.username ?? null,
      'reply', // Addressing gate below enforces strict reply-to-bot OR OpenGenerate mention
    );
    const isExplicitBotMention = extracted.mentionedBot;

    if (!isReplyToBot && !isExplicitBotMention) {
      return { status: 'ignored', reason: 'not_addressed_to_bot' };
    }
    if (!extracted.matched) {
      return { status: 'ignored', reason: extracted.reason ?? 'too_short' };
    }

    // 5. Verify neither channel owner nor asker is banned.
    const [owner, asker] = await Promise.all([
      this.users.getById(channel.ownerUserId),
      isAnonymousGroupAdmin ? Promise.resolve(null) : this.users.getById(message.from.id),
    ]);
    if (!owner || owner.isBanned) {
      return { status: 'ignored', reason: 'owner_banned' };
    }
    if (asker?.isBanned) {
      return { status: 'ignored', reason: 'asker_banned' };
    }

    // 6. Resolve conversation context (previous bot Q&A thread, channel post, replied message, or latest channel post).
    let threadRootMsgId = message.message_id;
    let channelMessageId: number | null = null;
    let post: ChannelPost | null = null;
    let fallbackPostText: string | null = null;

    if (prevBotInteraction && prevBotInteraction.channelId === channel.id) {
      threadRootMsgId = prevBotInteraction.threadRootMsgId;
      channelMessageId = prevBotInteraction.channelMessageId;
      post =
        prevBotInteraction.postId !== null
          ? await this.posts.getById(prevBotInteraction.postId)
          : null;
      fallbackPostText = prevBotInteraction.fallbackPostText;
    } else if (reply) {
      threadRootMsgId = reply.message_id;
      const origin = extractChannelForwardOrigin(reply);
      if (origin && origin.channelChatId === channel.telegramChatId) {
        channelMessageId = origin.channelMessageId;
        if (channelMessageId === null) {
          const cached = await this.kv.get<{ channelMessageId: number }>(
            forwardCacheKey(message.chat.id, reply.message_id),
          );
          if (cached && Number.isSafeInteger(cached.channelMessageId)) {
            channelMessageId = cached.channelMessageId;
          }
        }
        if (channelMessageId !== null) {
          post = await this.posts.getByChannelAndTelegramMessageId(channel.id, channelMessageId);
        }
        fallbackPostText = (reply.text ?? reply.caption ?? '').trim() || null;
      } else {
        // User replied to another bot message or another group member while addressing OpenGenerate
        fallbackPostText = (reply.text ?? reply.caption ?? '').trim() || null;
        const latest = await this.posts.listByChannel(channel.id, 'published', 1, 1);
        post = latest.items[0] ?? null;
      }
    } else {
      // Standalone message mentioning OpenGenerate directly in the group
      const latest = await this.posts.listByChannel(channel.id, 'published', 1, 1);
      post = latest.items[0] ?? null;
      if (!post) {
        fallbackPostText = `Channel: ${channel.title}`;
      }
    }

    if (!post && channel.contentConfig.qaOnlyTrackedPosts && !isReplyToBot) {
      return { status: 'ignored', reason: 'untracked_post' };
    }
    if (!post && !fallbackPostText) {
      fallbackPostText = `Channel: ${channel.title}`;
    }

    // 7. Verify channel owner's plan entitlement & daily quotas before queueing.
    const ent = await this.plans.getUserEntitlements(channel.ownerUserId);
    if (!ent.plan.allowDiscussionQa) {
      return { status: 'ignored', reason: 'plan_disallows_qa' };
    }
    if (
      ent.usageToday.aiRequests >= ent.plan.dailyAiRequests ||
      ent.usageToday.qaAnswers >= ent.plan.dailyAiRequests
    ) {
      return { status: 'quota_exceeded', reason: 'daily_quota_reached' };
    }

    // 8. Per-user cooldown & per-channel 1-minute burst protection (KV-backed, portable).
    const askerId = isAnonymousGroupAdmin ? channel.ownerUserId : message.from.id;
    const cdKey = userCooldownKey(channel.id, askerId);
    const onCooldown = await this.kv.get<number>(cdKey);
    if (onCooldown !== null) {
      return { status: 'rate_limited', reason: 'user_cooldown' };
    }

    const minuteBucket = Math.floor(this.clock.now() / 60);
    const burstKey = channelBurstKey(channel.id, minuteBucket);
    const burstCount = (await this.kv.get<number>(burstKey)) ?? 0;
    if (burstCount >= MAX_CHANNEL_QA_PER_MINUTE) {
      return { status: 'rate_limited', reason: 'channel_burst_limit' };
    }

    // 9. Atomically record the pending Q&A interaction (deduped by chat + question msg id).
    const { created, interaction } = await this.qaRepo.createPendingIfAbsent({
      channelId: channel.id,
      discussionChatId: message.chat.id,
      threadRootMsgId,
      channelMessageId,
      postId: post?.id ?? null,
      askerUserId: askerId,
      askerName: isAnonymousGroupAdmin
        ? message.sender_chat && 'title' in message.sender_chat && message.sender_chat.title
          ? message.sender_chat.title
          : 'Group Admin'
        : formatAskerName(message.from),
      questionMessageId: message.message_id,
      questionText: extracted.cleanedQuestion,
      fallbackPostText: post ? null : fallbackPostText,
    });

    if (!created) {
      return { status: 'duplicate', interactionId: interaction.id };
    }

    // Record cooldown & burst counters only for newly accepted interactions.
    await Promise.all([
      this.kv.set(cdKey, this.clock.now(), channel.contentConfig.qaCooldownSec),
      this.kv.set(burstKey, burstCount + 1, CHANNEL_BURST_TTL_SEC),
    ]);

    // 10. Enqueue high-priority background job (immediately wakes Node WorkerLoop / tgcloud pump).
    await this.jobs.enqueue(
      'qa.answer',
      { interactionId: interaction.id },
      { priority: 10, idempotencyKey: `qa:${interaction.id}` },
    );

    return { status: 'queued', interactionId: interaction.id };
  }

  // ---------------------------------------------------------------------------
  // Durable Background Job Processor (`qa.answer`)
  // ---------------------------------------------------------------------------

  async processInteraction(interactionId: number): Promise<QaProcessResult> {
    const claimed = await this.qaRepo.claimForProcessing(interactionId);
    if (!claimed) {
      return { status: 'skipped', interactionId, reason: 'already_claimed' };
    }

    const channel = await this.channels.getById(claimed.channelId);
    if (channel?.status !== 'active' || !channel.contentConfig.qaEnabled) {
      await this.qaRepo.markTerminalStatus(claimed.id, 'skipped', 'Channel Q&A inactive.');
      return { status: 'skipped', interactionId: claimed.id, reason: 'channel_inactive' };
    }

    if (!(await this.platformSettings.isGlobalAutomationEnabled())) {
      await this.qaRepo.markTerminalStatus(claimed.id, 'skipped', 'Global automation paused.');
      return { status: 'skipped', interactionId: claimed.id, reason: 'global_automation_disabled' };
    }

    const owner = await this.users.getById(channel.ownerUserId);
    if (!owner || owner.isBanned) {
      await this.qaRepo.markTerminalStatus(claimed.id, 'skipped', 'Channel owner suspended.');
      return { status: 'skipped', interactionId: claimed.id, reason: 'owner_banned' };
    }

    const ent = await this.plans.getUserEntitlements(channel.ownerUserId);
    if (!ent.plan.allowDiscussionQa) {
      await this.qaRepo.markTerminalStatus(claimed.id, 'skipped', 'Plan does not allow Q&A.');
      return { status: 'skipped', interactionId: claimed.id, reason: 'plan_disallows_qa' };
    }

    let answerHtml = claimed.answerHtml;

    // Generate AI answer ONLY if not already persisted from an earlier attempt (saves tokens on 429 retry!)
    if (!answerHtml) {
      const qaQuota = await this.plans.consumeDailyQuota(channel.ownerUserId, 'qa_answers', 1);
      if (!qaQuota.allowed) {
        const msg = `Daily Q&A quota reached (${qaQuota.used}/${qaQuota.limit}).`;
        await this.qaRepo.markTerminalStatus(claimed.id, 'quota_exceeded', msg);
        return { status: 'quota_exceeded', interactionId: claimed.id, reason: msg };
      }

      // Best-effort typing indicator so discussion group readers get instant feedback
      try {
        await this.api.call('sendChatAction', {
          chat_id: claimed.discussionChatId,
          action: 'typing',
        });
      } catch {
        // Ignore typing failures (never abort Q&A)
      }

      const [post, history] = await Promise.all([
        claimed.postId !== null ? this.posts.getById(claimed.postId) : Promise.resolve(null),
        this.qaRepo.listRecentAnsweredInThread(
          claimed.discussionChatId,
          claimed.threadRootMsgId,
          claimed.id,
          MAX_THREAD_HISTORY_TURNS,
        ),
      ]);
      const sourceItem = post !== null ? await this.contentItems.getById(post.contentItemId) : null;

      const built = buildQaPrompt({
        channel,
        post,
        sourceItem,
        fallbackPostText: claimed.fallbackPostText,
        history,
        question: claimed.questionText,
        askerName: claimed.askerName,
      });

      try {
        const aiRes = await this.ai.complete({
          channelId: channel.id,
          userId: channel.ownerUserId,
          operation: 'qa',
          role: 'qa',
          preferredModelId: channel.contentConfig.preferredModelId,
          systemPrompt: built.systemPrompt,
          messages: built.messages,
          temperature: 0.3,
          maxTokens: built.maxTokens,
          enforceQuota: true,
        });

        answerHtml = sanitizeQaAnswerHtml(aiRes.text);
        if (!answerHtml) {
          await this.qaRepo.markTerminalStatus(claimed.id, 'failed', 'AI returned empty answer.');
          return {
            status: 'failed',
            interactionId: claimed.id,
            error: 'AI returned empty answer.',
          };
        }

        // Persist answer BEFORE sending to Telegram so a 429 retry never double-calls AI
        await this.qaRepo.saveGeneratedAnswer(claimed.id, {
          answerHtml,
          aiProviderId: aiRes.providerId,
          aiModelId: aiRes.model,
          latencyMs: aiRes.latencyMs,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (err instanceof DomainError && err.code === 'LIMIT_EXCEEDED') {
          await this.qaRepo.markTerminalStatus(claimed.id, 'quota_exceeded', msg);
          return { status: 'quota_exceeded', interactionId: claimed.id, reason: msg };
        }
        await this.qaRepo.markTerminalStatus(claimed.id, 'failed', msg);
        this.logger.warn('qa.ai.failed', {
          interactionId: claimed.id,
          channelId: channel.id,
          error: msg,
        });
        return { status: 'failed', interactionId: claimed.id, error: msg };
      }
    }

    // Send the reply to the linked discussion group
    try {
      const sent = await this.api.call('sendMessage', {
        chat_id: claimed.discussionChatId,
        text: answerHtml,
        parse_mode: 'HTML',
        reply_parameters: {
          message_id: claimed.questionMessageId,
          allow_sending_without_reply: true,
        },
        link_preview_options: { is_disabled: true },
      });

      await this.qaRepo.markAnswered(claimed.id, sent.message_id);
      return {
        status: 'answered',
        interactionId: claimed.id,
        botReplyMessageId: sent.message_id,
      };
    } catch (err) {
      if (err instanceof TelegramApiError && err.code === 429 && err.retryAfter) {
        await this.qaRepo.markPendingForRetry(claimed.id, `Telegram 429: ${err.description}`);
        throw new JobRetryError(`Telegram 429 retry_after=${err.retryAfter}s`, err.retryAfter + 1);
      }
      const msg = err instanceof TelegramApiError ? err.description : String(err);
      await this.qaRepo.markTerminalStatus(claimed.id, 'failed', msg);
      this.logger.warn('qa.send.failed', {
        interactionId: claimed.id,
        channelId: channel.id,
        discussionChatId: claimed.discussionChatId,
        error: msg,
      });
      return { status: 'failed', interactionId: claimed.id, error: msg };
    }
  }

  // ---------------------------------------------------------------------------
  // Channel Admin Controls, Group Diagnostics, History & Dry-Run Test
  // ---------------------------------------------------------------------------

  async getChannelQaDashboard(actorId: number, channelId: number): Promise<ChannelQaDashboard> {
    let channel = await this.assertOwnerOrSuperAdmin(actorId, channelId);
    if (!channel.linkedChatId) {
      channel = await this.syncChannelLinkedChat(channel);
    }
    const [entitlements, stats24h, stats7d] = await Promise.all([
      this.plans.getUserEntitlements(channel.ownerUserId),
      this.qaRepo.summarizeChannel(channel.id, 86_400),
      this.qaRepo.summarizeChannel(channel.id, 7 * 86_400),
    ]);
    return { channel, entitlements, stats24h, stats7d };
  }

  async listChannelQaHistory(
    actorId: number,
    channelId: number,
    page = 1,
    pageSize = 6,
  ): Promise<{ channel: Channel; page: PageResult<QaInteraction> }> {
    const channel = await this.assertOwnerOrSuperAdmin(actorId, channelId);
    const list = await this.qaRepo.listByChannel(channel.id, page, pageSize);
    return { channel, page: list };
  }

  /**
   * Sync the live Telegram `linked_chat_id` for a channel automatically so users never have to
   * manually re-verify permissions just to detect a newly linked discussion group.
   */
  private async syncChannelLinkedChat(channel: Channel): Promise<Channel> {
    try {
      const chat = await this.api.call('getChat', { chat_id: channel.telegramChatId });
      const liveLinked =
        'linked_chat_id' in chat && typeof chat.linked_chat_id === 'number'
          ? chat.linked_chat_id
          : null;
      if (liveLinked !== channel.linkedChatId) {
        return (await this.channels.updateLinkedChatId(channel.id, liveLinked)) ?? channel;
      }
    } catch (err) {
      this.logger.debug('qa.sync_linked_chat_failed', {
        channelId: channel.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return channel;
  }

  /**
   * Verify live Telegram membership & send permissions in the channel's linked discussion group.
   * Always syncs `linked_chat_id` live from Telegram first so newly linked groups work seamlessly.
   */
  async verifyDiscussionGroupAccess(
    actorId: number,
    channelId: number,
  ): Promise<DiscussionGroupStatus> {
    let channel = await this.assertOwnerOrSuperAdmin(actorId, channelId);
    channel = await this.syncChannelLinkedChat(channel);
    if (!channel.linkedChatId) {
      return {
        linked: false,
        linkedChatId: null,
        groupTitle: null,
        botInGroup: false,
        botIsAdmin: false,
        botCanSendMessages: false,
        error: 'No discussion group is linked to this channel in Telegram.',
        errorCode: 'no_linked_group',
      };
    }

    const botInfo = await this.getBotInfo();
    if (!botInfo) {
      return {
        linked: true,
        linkedChatId: channel.linkedChatId,
        groupTitle: null,
        botInGroup: false,
        botIsAdmin: false,
        botCanSendMessages: false,
        error: 'Could not retrieve bot identity via getMe.',
        errorCode: 'bot_identity_failed',
      };
    }

    let groupTitle: string | null = null;
    try {
      const chat = await this.api.call('getChat', { chat_id: channel.linkedChatId });
      groupTitle = 'title' in chat && typeof chat.title === 'string' ? chat.title : null;
    } catch (err) {
      const msg = err instanceof TelegramApiError ? err.description : String(err);
      return {
        linked: true,
        linkedChatId: channel.linkedChatId,
        groupTitle: null,
        botInGroup: false,
        botIsAdmin: false,
        botCanSendMessages: false,
        error: `Cannot access discussion group: ${msg}`,
        errorCode: 'group_inaccessible',
      };
    }

    try {
      const member = await this.api.call('getChatMember', {
        chat_id: channel.linkedChatId,
        user_id: botInfo.id,
      });
      const rights = inspectGroupBotMember(member);
      const errorCode: DiscussionGroupErrorCode | null = !rights.inGroup
        ? 'bot_not_in_group'
        : !rights.canSend
          ? 'bot_cannot_send'
          : null;
      const error =
        errorCode === 'bot_not_in_group'
          ? 'Bot is not a member of the linked discussion group. Add the bot to the group.'
          : errorCode === 'bot_cannot_send'
            ? 'Bot does not have permission to send messages in the discussion group.'
            : null;

      await this.audit.record({
        actorId,
        action: 'qa.group_verified',
        targetType: 'channel',
        targetId: String(channel.id),
        details: {
          linkedChatId: channel.linkedChatId,
          botInGroup: rights.inGroup,
          botIsAdmin: rights.isAdmin,
          botCanSendMessages: rights.canSend,
        },
      });

      return {
        linked: true,
        linkedChatId: channel.linkedChatId,
        groupTitle,
        botInGroup: rights.inGroup,
        botIsAdmin: rights.isAdmin,
        botCanSendMessages: rights.canSend,
        error,
        errorCode,
      };
    } catch (err) {
      const msg = err instanceof TelegramApiError ? err.description : String(err);
      return {
        linked: true,
        linkedChatId: channel.linkedChatId,
        groupTitle,
        botInGroup: false,
        botIsAdmin: false,
        botCanSendMessages: false,
        error: `Could not inspect bot permissions in discussion group: ${msg}`,
        errorCode: 'group_check_failed',
      };
    }
  }

  /**
   * Run a dry-run Q&A test against the channel's latest published (or pending) post
   * without posting anything to the real discussion group.
   */
  async testQaOnLatestPost(
    actorId: number,
    channelId: number,
    question: string,
  ): Promise<QaDryRunResult> {
    const channel = await this.assertOwnerOrSuperAdmin(actorId, channelId);
    const trimmedQ = question.trim();
    if (trimmedQ.length < 2) {
      throw new DomainError('VALIDATION', 'Please send a question of at least 2 characters.');
    }

    const ent = await this.plans.getUserEntitlements(channel.ownerUserId);
    if (!ent.plan.allowDiscussionQa) {
      throw new DomainError(
        'FORBIDDEN',
        'Discussion group AI Q&A requires a plan with Discussion Q&A enabled.',
      );
    }

    const published = await this.posts.listByChannel(channel.id, 'published', 1, 1);
    let post = published.items[0] ?? null;
    if (!post) {
      const anyPost = await this.posts.listByChannel(channel.id, 'all', 1, 1);
      post = anyPost.items[0] ?? null;
    }
    if (!post) {
      throw new DomainError(
        'NOT_FOUND',
        'No posts found for this channel yet. Process or publish at least one post before testing Q&A.',
      );
    }

    const sourceItem = await this.contentItems.getById(post.contentItemId);
    const built = buildQaPrompt({
      channel,
      post,
      sourceItem,
      fallbackPostText: null,
      history: [],
      question: trimmedQ,
      askerName: 'Admin Dry-Run',
    });

    const aiRes = await this.ai.complete({
      channelId: channel.id,
      userId: actorId,
      operation: 'qa',
      role: 'qa',
      preferredModelId: channel.contentConfig.preferredModelId,
      systemPrompt: built.systemPrompt,
      messages: built.messages,
      temperature: 0.3,
      maxTokens: built.maxTokens,
      enforceQuota: true,
    });

    const answerHtml = sanitizeQaAnswerHtml(aiRes.text);
    return {
      postTitle: post.title,
      postId: post.id,
      question: trimmedQ,
      answerHtml: answerHtml || '(empty response)',
      model: aiRes.model,
      providerName: aiRes.providerName,
      latencyMs: aiRes.latencyMs,
    };
  }

  async pruneOldInteractions(): Promise<number> {
    return this.qaRepo.pruneOlderThan();
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private async getBotInfo(): Promise<{ id: number; username: string | null } | null> {
    if (this.botInfoCache) return this.botInfoCache;
    try {
      const me = await this.api.call('getMe');
      this.botInfoCache = { id: me.id, username: me.username ?? null };
      return this.botInfoCache;
    } catch (err) {
      this.logger.warn('qa.get_me.failed', {
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }

  private async assertOwnerOrSuperAdmin(actorId: number, channelId: number): Promise<Channel> {
    const actor = await this.users.getById(actorId);
    if (!actor || actor.isBanned) {
      throw new DomainError('FORBIDDEN', 'Account is not authorized.');
    }
    const channel = await this.channels.getById(channelId);
    if (!channel) {
      throw new DomainError('NOT_FOUND', `Channel #${channelId} not found.`);
    }
    if (channel.ownerUserId !== actorId && actor.role !== 'super_admin') {
      throw new DomainError('FORBIDDEN', 'You do not have permission to manage this channel.');
    }
    return channel;
  }
}
