import type { Update } from '@grammyjs/types';
import { BotRouter } from './bot/router.js';
import { JobQueue } from './jobs/queue.js';
import { JobRunner, type TickOptions, type TickResult } from './jobs/runner.js';
import { createConsoleLogger } from './logging.js';
import type { Clock, HttpFetch, JobKicker, KvStore, Logger, SqlDriver } from './ports.js';
import { MandatoryChannelService } from './services/mandatory-channels.js';
import { PlatformSettingsService } from './services/platform-settings.js';
import { SupportService } from './services/support.js';
import { UiTextService } from './services/ui-texts.js';
import { UserManagementService } from './services/user-management.js';
import {
  MandatoryChannelRepository,
  SupportTicketRepository,
  UiTextOverrideRepository,
} from './storage/phase1-repositories.js';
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
  /** Process one Telegram Update (idempotent by update_id). */
  handleUpdate(update: Update): Promise<{ deduplicated: boolean }>;
  /** Process one bounded batch of due background jobs. */
  tickJobs(opts?: TickOptions): Promise<TickResult>;
  /** Enqueue routine house-keeping (pruning old updates, expired KV rows, finished jobs). */
  scheduleMaintenance(): Promise<void>;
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

  // Built-in system jobs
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

  runner.register('system.maintenance', async () => {
    const prunedUpdates = await dedupe.pruneOlderThan(7 * 86400);
    const prunedJobs = await jobs.purgeFinished(14 * 86400);
    const prunedKv = await sqlKv.pruneExpired();
    logger.info('system.maintenance.completed', { prunedUpdates, prunedJobs, prunedKv });
  });

  const router = new BotRouter({
    api: deps.api,
    users,
    audit,
    jobs,
    kv,
    logger,
    superAdminIds,
    userMgmt,
    support,
    mandatoryChannels,
    uiTexts,
    platformSettings,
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

    async handleUpdate(update: Update): Promise<{ deduplicated: boolean }> {
      if (typeof update.update_id === 'number') {
        const fresh = await dedupe.claim(update.update_id);
        if (!fresh) return { deduplicated: true };
      }
      if (update.message) {
        await router.handleMessage(update.message);
      } else if (update.callback_query) {
        await router.handleCallbackQuery(update.callback_query);
      }
      return { deduplicated: false };
    },

    async tickJobs(opts?: TickOptions): Promise<TickResult> {
      return runner.tick(opts);
    },

    async scheduleMaintenance(): Promise<void> {
      const hourBucket = Math.floor(clock.now() / 3600);
      await jobs.enqueue(
        'system.maintenance',
        {},
        { idempotencyKey: `maint:${hourBucket}`, priority: 500 },
      );
    },
  };
}
