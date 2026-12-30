import type { Update } from '@grammyjs/types';
import { BotRouter } from './bot/screens.js';
import { JobQueue } from './jobs/queue.js';
import { JobRunner, type TickOptions, type TickResult } from './jobs/runner.js';
import { createConsoleLogger } from './logging.js';
import type { Clock, HttpFetch, JobKicker, KvStore, Logger, SqlDriver } from './ports.js';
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

export interface ChannelPilotApp {
  readonly users: UserRepository;
  readonly audit: AuditRepository;
  readonly settings: SettingsRepository;
  readonly kv: KvStore;
  readonly jobs: JobQueue;
  readonly runner: JobRunner;
  readonly logger: Logger;
  /** Process one Telegram Update (idempotent by update_id). */
  handleUpdate(update: Update): Promise<{ deduplicated: boolean }>;
  /** Process one bounded batch of due background jobs. */
  tickJobs(opts?: TickOptions): Promise<TickResult>;
  /** Enqueue routine house-keeping (pruning old updates & finished jobs). */
  scheduleMaintenance(): Promise<void>;
}

const systemClock: Clock = { now: () => Math.floor(Date.now() / 1000) };

export function createApp(deps: AppDependencies): ChannelPilotApp {
  const clock = deps.clock ?? systemClock;
  const logger = deps.logger ?? createConsoleLogger('info');
  const kv = deps.kv ?? new SqlKvStore(deps.db, clock);
  const users = new UserRepository(deps.db, clock);
  const audit = new AuditRepository(deps.db, clock);
  const settings = new SettingsRepository(deps.db, clock);
  const dedupe = new UpdateDedupeRepository(deps.db, clock);
  const jobs = new JobQueue(deps.db, clock, deps.kicker);
  const runner = new JobRunner(jobs, clock, logger);
  const superAdminIds = new Set<number>(deps.superAdminIds ?? []);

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
    logger.info('system.maintenance.completed', { prunedUpdates, prunedJobs });
  });

  const router = new BotRouter({
    api: deps.api,
    users,
    audit,
    jobs,
    logger,
    superAdminIds,
  });

  return {
    users,
    audit,
    settings,
    kv,
    jobs,
    runner,
    logger,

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
