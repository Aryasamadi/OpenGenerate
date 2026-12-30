import type { Update } from '@grammyjs/types';
import { BotRouter } from './bot/router.js';
import { JobQueue } from './jobs/queue.js';
import { JobRunner, type TickOptions, type TickResult } from './jobs/runner.js';
import { createConsoleLogger } from './logging.js';
import type { Clock, HttpFetch, JobKicker, KvStore, Logger, SqlDriver } from './ports.js';
import type { SecretBox } from './security/crypto.js';
import { AiService } from './services/ai.js';
import { ArticleLinkService } from './services/articles.js';
import { BillingService } from './services/billing.js';
import { BroadcastService } from './services/broadcasts.js';
import { ChannelService } from './services/channels.js';
import { MandatoryChannelService } from './services/mandatory-channels.js';
import { OpsService } from './services/ops.js';
import { PipelineService } from './services/pipeline.js';
import { PlanService } from './services/plans.js';
import { PlatformSettingsService } from './services/platform-settings.js';
import { PromoService } from './services/promos.js';
import { QaService } from './services/qa.js';
import { ReferralService } from './services/referrals.js';
import { SourceService } from './services/sources.js';
import { SupportService } from './services/support.js';
import { UiTextService } from './services/ui-texts.js';
import { UserManagementService } from './services/user-management.js';
import { WalletService } from './services/wallet.js';
import { ArticleLinkRepository } from './storage/article-links-repository.js';
import {
  MandatoryChannelRepository,
  SupportTicketRepository,
  UiTextOverrideRepository,
} from './storage/phase1-repositories.js';
import {
  PaymentOrderRepository,
  PaymentReceiptRepository,
  PlanRepository,
  PromoCodeRepository,
  ReferralRewardRepository,
  SubscriptionRepository,
  UsageCounterRepository,
  WalletLedgerRepository,
} from './storage/phase2-repositories.js';
import { ChannelRepository, ChannelTokenRepository } from './storage/phase3-repositories.js';
import { ContentItemRepository, SourceRepository } from './storage/phase4-repositories.js';
import {
  AiModelRepository,
  AiProviderRepository,
  AiUsageRepository,
} from './storage/phase5-repositories.js';
import { PostRepository } from './storage/phase6-repositories.js';
import { QaInteractionRepository } from './storage/phase7-repositories.js';
import { BroadcastRepository } from './storage/phase8-repositories.js';
import {
  AuditRepository,
  SettingsRepository,
  SqlKvStore,
  UpdateDedupeRepository,
  UserRepository,
} from './storage/repositories.js';
import type { BotApi } from './telegram/api.js';

export interface AppDependencies {
  db: SqlDriver;
  api: BotApi;
  fetch: HttpFetch;
  kv?: KvStore;
  clock?: Clock;
  logger?: Logger;
  kicker?: JobKicker;
  /** Optional AES-256-GCM SecretBox for encrypted source credentials & private AI keys. */
  secretBox?: SecretBox;
  /** Allow private/loopback URLs for content sources & AI gateways (off by default for SSRF protection). */
  allowPrivateSourceUrls?: boolean;
  /** Telegram user IDs promoted to super_admin on first interaction. */
  superAdminIds?: Iterable<number>;
}

export interface OpenGenerateApp {
  readonly users: UserRepository;
  readonly audit: AuditRepository;
  readonly settings: SettingsRepository;
  readonly kv: KvStore;
  readonly jobs: JobQueue;
  readonly runner: JobRunner;
  readonly logger: Logger;
  readonly userMgmt: UserManagementService;
  readonly support: SupportService;
  readonly mandatoryChannels: MandatoryChannelService;
  readonly uiTexts: UiTextService;
  readonly platformSettings: PlatformSettingsService;
  readonly wallet: WalletService;
  readonly plans: PlanService;
  readonly promos: PromoService;
  readonly referrals: ReferralService;
  readonly billing: BillingService;
  readonly channels: ChannelService;
  readonly sources: SourceService;
  readonly contentItems: ContentItemRepository;
  readonly ai: AiService;
  readonly posts: PostRepository;
  readonly articleLinks: ArticleLinkRepository;
  readonly articles: ArticleLinkService;
  readonly pipeline: PipelineService;
  readonly qaInteractions: QaInteractionRepository;
  readonly qa: QaService;
  readonly broadcastRepo: BroadcastRepository;
  readonly broadcasts: BroadcastService;
  readonly ops: OpsService;
  /** Process one Telegram Update (idempotent by update_id). */
  handleUpdate(update: Update): Promise<{ deduplicated: boolean }>;
  /** Process one bounded batch of due background jobs. */
  tickJobs(opts?: TickOptions): Promise<TickResult>;
  /** Enqueue due content source polls respecting global automation & per-channel concurrency. */
  scheduleDueSources(limit?: number): Promise<number>;
  /** Enqueue pending AI content processing & due post publishing jobs. */
  schedulePipeline(limit?: number): Promise<{ processJobs: number; publishJobs: number }>;
  /** Enqueue routine house-keeping (pruning old updates, expired KV rows, finished jobs, expired subs, tokens, stale items, AI logs, article links & Q&A history). */
  scheduleMaintenance(): Promise<void>;
  /** Register localized Telegram slash commands (`setMyCommands`) in Persian and English (best-effort). */
  registerBotCommands(): Promise<void>;
}

const systemClock: Clock = { now: () => Math.floor(Date.now() / 1000) };

export function createApp(deps: AppDependencies): OpenGenerateApp {
  const clock = deps.clock ?? systemClock;
  const logger = deps.logger ?? createConsoleLogger('info');
  const sqlKv = new SqlKvStore(deps.db, clock);
  const kv = deps.kv ?? sqlKv;

  const users = new UserRepository(deps.db, clock);
  const audit = new AuditRepository(deps.db, clock);
  const settings = new SettingsRepository(deps.db, clock);
  const dedupe = new UpdateDedupeRepository(deps.db, clock);
  const ticketRepo = new SupportTicketRepository(deps.db, clock);
  const mandatoryRepo = new MandatoryChannelRepository(deps.db, clock);
  const uiTextRepo = new UiTextOverrideRepository(deps.db, clock);

  const walletRepo = new WalletLedgerRepository(deps.db, clock);
  const planRepo = new PlanRepository(deps.db, clock);
  const subRepo = new SubscriptionRepository(deps.db, clock);
  const usageRepo = new UsageCounterRepository(deps.db, clock);
  const promoRepo = new PromoCodeRepository(deps.db, clock);
  const orderRepo = new PaymentOrderRepository(deps.db, clock);
  const receiptRepo = new PaymentReceiptRepository(deps.db, clock);
  const referralRepo = new ReferralRewardRepository(deps.db, clock);

  const channelRepo = new ChannelRepository(deps.db, clock);
  const channelTokenRepo = new ChannelTokenRepository(deps.db, clock);

  const sourceRepo = new SourceRepository(deps.db, clock);
  const contentItems = new ContentItemRepository(deps.db, clock);

  const aiProviderRepo = new AiProviderRepository(deps.db, clock);
  const aiModelRepo = new AiModelRepository(deps.db, clock);
  const aiUsageRepo = new AiUsageRepository(deps.db, clock);

  const posts = new PostRepository(deps.db, clock);
  const articleLinks = new ArticleLinkRepository(deps.db, clock);
  const qaInteractions = new QaInteractionRepository(deps.db, clock);
  const broadcastRepo = new BroadcastRepository(deps.db, clock);

  const jobs = new JobQueue(deps.db, clock, deps.kicker);
  const runner = new JobRunner(jobs, clock, logger);
  const superAdminIds = new Set<number>(deps.superAdminIds ?? []);

  const userMgmt = new UserManagementService(users, audit, superAdminIds);
  const platformSettings = new PlatformSettingsService(settings, audit, userMgmt);
  const support = new SupportService(ticketRepo, users, audit, userMgmt);
  const mandatoryChannels = new MandatoryChannelService(
    mandatoryRepo,
    settings,
    kv,
    deps.api,
    audit,
    logger,
    userMgmt,
  );
  const uiTexts = new UiTextService(uiTextRepo, audit, userMgmt);

  const wallet = new WalletService(walletRepo, users, audit, userMgmt);
  const plans = new PlanService(
    planRepo,
    subRepo,
    usageRepo,
    audit,
    clock,
    userMgmt,
    users,
    channelRepo,
  );
  const promos = new PromoService(promoRepo, audit, clock, userMgmt);
  const referrals = new ReferralService(users, referralRepo, wallet, settings, audit, userMgmt);
  const billing = new BillingService(
    orderRepo,
    receiptRepo,
    subRepo,
    users,
    settings,
    audit,
    deps.api,
    logger,
    plans,
    promos,
    wallet,
    referrals,
    userMgmt,
  );
  const channels = new ChannelService(
    channelRepo,
    channelTokenRepo,
    users,
    audit,
    deps.api,
    clock,
    logger,
    plans,
    userMgmt,
  );
  const sources = new SourceService(
    sourceRepo,
    contentItems,
    channelRepo,
    users,
    audit,
    jobs,
    deps.fetch,
    clock,
    logger,
    plans,
    platformSettings,
    deps.secretBox,
    deps.allowPrivateSourceUrls ?? false,
  );
  const ai = new AiService(
    aiProviderRepo,
    aiModelRepo,
    aiUsageRepo,
    channelRepo,
    users,
    audit,
    kv,
    deps.fetch,
    clock,
    logger,
    plans,
    userMgmt,
    deps.secretBox,
    deps.allowPrivateSourceUrls ?? false,
  );
  const articles = new ArticleLinkService(
    articleLinks,
    channelRepo,
    posts,
    users,
    deps.api,
    clock,
    logger,
  );
  const pipeline = new PipelineService(
    posts,
    contentItems,
    sourceRepo,
    channelRepo,
    users,
    audit,
    jobs,
    deps.api,
    clock,
    logger,
    ai,
    plans,
    platformSettings,
    sources,
    articles,
    deps.fetch,
    deps.allowPrivateSourceUrls ?? false,
  );
  const qa = new QaService(
    qaInteractions,
    channelRepo,
    posts,
    contentItems,
    users,
    audit,
    jobs,
    kv,
    deps.api,
    clock,
    logger,
    ai,
    plans,
    platformSettings,
  );
  const broadcasts = new BroadcastService(broadcastRepo, audit, jobs, deps.api, logger, userMgmt);
  const ops = new OpsService(
    deps.db,
    clock,
    jobs,
    aiUsageRepo,
    broadcastRepo,
    audit,
    platformSettings,
    userMgmt,
  );

  // Built-in system & content pipeline jobs
  runner.register('system.ping', async (payload, { job }) => {
    const requestedBy =
      payload && typeof payload === 'object' && 'requestedBy' in payload
        ? Number((payload as { requestedBy: unknown }).requestedBy)
        : null;
    await audit.record({
      actorId: Number.isFinite(requestedBy) ? requestedBy : null,
      action: 'system.ping.completed',
      targetType: 'job',
      targetId: String(job.id),
      details: { attempts: job.attempts },
    });
    logger.info('system.ping.completed', { jobId: job.id, requestedBy });
  });

  runner.register('source.poll', async (payload) => {
    const sourceId =
      payload && typeof payload === 'object' && 'sourceId' in payload
        ? Number((payload as { sourceId: unknown }).sourceId)
        : 0;
    if (!Number.isSafeInteger(sourceId) || sourceId <= 0) return;
    const res = await sources.pollSource(sourceId);
    if (res.status === 'ok' && res.insertedCount > 0) {
      await pipeline.enqueuePendingPipelineJobs(10);
    }
  });

  runner.register('item.process', async (payload) => {
    const itemId =
      payload && typeof payload === 'object' && 'itemId' in payload
        ? Number((payload as { itemId: unknown }).itemId)
        : 0;
    if (!Number.isSafeInteger(itemId) || itemId <= 0) return;
    await pipeline.processItem(itemId);
  });

  runner.register('post.publish', async (payload) => {
    const postId =
      payload && typeof payload === 'object' && 'postId' in payload
        ? Number((payload as { postId: unknown }).postId)
        : 0;
    if (!Number.isSafeInteger(postId) || postId <= 0) return;
    await pipeline.publishPost(postId);
  });

  runner.register('qa.answer', async (payload) => {
    const interactionId =
      payload && typeof payload === 'object' && 'interactionId' in payload
        ? Number((payload as { interactionId: unknown }).interactionId)
        : 0;
    if (!Number.isSafeInteger(interactionId) || interactionId <= 0) return;
    await qa.processInteraction(interactionId);
  });

  runner.register('broadcast.step', async (payload, ctx) => {
    const broadcastId =
      payload && typeof payload === 'object' && 'broadcastId' in payload
        ? Number((payload as { broadcastId: unknown }).broadcastId)
        : 0;
    if (!Number.isSafeInteger(broadcastId) || broadcastId <= 0) return;
    await broadcasts.processBatch(broadcastId, (delaySec) => ctx.reschedule(delaySec));
  });

  runner.register('system.maintenance', async () => {
    const prunedUpdates = await dedupe.pruneOlderThan(7 * 86400);
    const prunedJobs = await jobs.purgeFinished(14 * 86400);
    const prunedKv = await sqlKv.pruneExpired();
    const expiredSubs = await plans.expireElapsedSubscriptions();
    const prunedTokens = await channels.pruneExpiredTokens();
    const prunedItems = await sources.pruneStaleItems();
    const prunedAiLogs = await ai.pruneOldUsageLogs();
    const prunedQaLogs = await qa.pruneOldInteractions();
    const prunedArticleLinks = await articles.pruneExpired();
    logger.info('system.maintenance.completed', {
      prunedUpdates,
      prunedJobs,
      prunedKv,
      expiredSubs,
      prunedTokens,
      prunedItems,
      prunedAiLogs,
      prunedQaLogs,
      prunedArticleLinks,
    });
  });

  const router = new BotRouter({
    api: deps.api,
    users,
    audit,
    jobs,
    kv,
    clock,
    logger,
    superAdminIds,
    userMgmt,
    support,
    mandatoryChannels,
    uiTexts,
    platformSettings,
    plans,
    wallet,
    promos,
    referrals,
    billing,
    channels,
    sources,
    ai,
    articles,
    pipeline,
    qa,
    broadcasts,
    ops,
  });

  return {
    users,
    audit,
    settings,
    kv,
    jobs,
    runner,
    logger,
    userMgmt,
    support,
    mandatoryChannels,
    uiTexts,
    platformSettings,
    wallet,
    plans,
    promos,
    referrals,
    billing,
    channels,
    sources,
    contentItems,
    ai,
    posts,
    articleLinks,
    articles,
    pipeline,
    qaInteractions,
    qa,
    broadcastRepo,
    broadcasts,
    ops,

    async handleUpdate(update: Update): Promise<{ deduplicated: boolean }> {
      if (typeof update.update_id === 'number' && update.update_id > 0) {
        const fresh = await dedupe.claim(update.update_id);
        if (!fresh) return { deduplicated: true };
      }
      if (update.pre_checkout_query) {
        await router.handlePreCheckoutQuery(update.pre_checkout_query);
      } else if (update.my_chat_member) {
        await router.handleMyChatMember(update.my_chat_member);
      } else if (update.message) {
        await router.handleMessage(update.message);
      } else if (update.callback_query) {
        await router.handleCallbackQuery(update.callback_query);
      }
      return { deduplicated: false };
    },

    async tickJobs(opts?: TickOptions): Promise<TickResult> {
      return runner.tick(opts);
    },

    async scheduleDueSources(limit = 20): Promise<number> {
      return sources.enqueueDueSourcePolls(limit);
    },

    async schedulePipeline(limit = 20): Promise<{ processJobs: number; publishJobs: number }> {
      return pipeline.enqueuePendingPipelineJobs(limit);
    },

    async scheduleMaintenance(): Promise<void> {
      const hourBucket = Math.floor(clock.now() / 3600);
      await jobs.enqueue(
        'system.maintenance',
        {},
        { idempotencyKey: `maint:${hourBucket}`, priority: 500 },
      );
    },

    async registerBotCommands(): Promise<void> {
      try {
        await deps.api.call('setMyCommands', {
          commands: [
            { command: 'start', description: 'منوی اصلی' },
            { command: 'create', description: 'ساخت پنل و مدیریت کانال‌ها' },
            { command: 'channels', description: 'کانال‌های من' },
            { command: 'transfer', description: 'انتقال یا بازیابی مالکیت کانال' },
            { command: 'subscribe', description: 'اشتراک، پلن‌ها و کیف پول' },
            { command: 'profile', description: 'حساب کاربری و دعوت دوستان' },
            { command: 'lang', description: 'تغییر زبان (فارسی / English)' },
            { command: 'support', description: 'پشتیبانی' },
            { command: 'help', description: 'راهنما و آموزش کامل' },
            { command: 'cancel', description: 'لغو عملیات جاری' },
          ],
          language_code: 'fa',
        });
        await deps.api.call('setMyCommands', {
          commands: [
            { command: 'start', description: 'Main menu' },
            { command: 'create', description: 'Create panel & manage channels' },
            { command: 'channels', description: 'My channels' },
            { command: 'transfer', description: 'Transfer or recover channel ownership' },
            { command: 'subscribe', description: 'Subscription, plans & wallet' },
            { command: 'profile', description: 'Account & referrals' },
            { command: 'lang', description: 'Change language' },
            { command: 'support', description: 'Support' },
            { command: 'help', description: 'Full guide & help' },
            { command: 'cancel', description: 'Cancel current action' },
          ],
        });
      } catch (err) {
        logger.warn('bot.set_my_commands_failed', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
  };
}
