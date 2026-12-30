import { validateTelegramHtml } from '../i18n/html-validator.js';
import type { JobQueue } from '../jobs/queue.js';
import type { Logger } from '../ports.js';
import type {
  Broadcast,
  BroadcastAudience,
  BroadcastRepository,
} from '../storage/phase8-repositories.js';
import type { AuditRepository, PageResult } from '../storage/repositories.js';
import { type BotApi, TelegramApiError } from '../telegram/api.js';
import { DomainError } from './errors.js';
import type { UserManagementService } from './user-management.js';

const VALID_AUDIENCES = new Set<BroadcastAudience>([
  'all',
  'channel_admins',
  'locale_fa',
  'locale_en',
  'active_subs',
]);

/** Safe wave size under Telegram's ~30 msg/sec global ceiling and Serverless invocation budget. */
export const DEFAULT_BROADCAST_BATCH_SIZE = 20;
const INTER_BATCH_DELAY_SECONDS = 1;

export interface BroadcastStepResult {
  status: 'continuing' | 'completed' | 'rate_limited' | 'stopped';
  sent: number;
  blocked: number;
  failed: number;
  retryAfter?: number;
}

function isPermanentUnreachableError(err: TelegramApiError): boolean {
  if (err.code === 403) return true;
  if (
    err.code === 400 &&
    /chat not found|user is deactivated|bot was blocked|PEER_ID_INVALID/i.test(err.description)
  ) {
    return true;
  }
  return false;
}

export class BroadcastService {
  constructor(
    private readonly broadcasts: BroadcastRepository,
    private readonly audit: AuditRepository,
    private readonly jobs: JobQueue,
    private readonly api: BotApi,
    private readonly logger: Logger,
    private readonly userMgmt: UserManagementService,
  ) {}

  async listBroadcasts(actorId: number, page = 1, pageSize = 6): Promise<PageResult<Broadcast>> {
    await this.userMgmt.assertSuperAdmin(actorId);
    return this.broadcasts.list(page, pageSize);
  }

  async getBroadcast(actorId: number, broadcastId: number): Promise<Broadcast> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const b = await this.broadcasts.getById(broadcastId);
    if (!b) throw new DomainError('NOT_FOUND', `Broadcast #${broadcastId} not found.`);
    return b;
  }

  async estimateAudience(actorId: number, audience: BroadcastAudience): Promise<number> {
    await this.userMgmt.assertSuperAdmin(actorId);
    if (!VALID_AUDIENCES.has(audience)) {
      throw new DomainError('VALIDATION', 'Invalid broadcast target audience.');
    }
    return this.broadcasts.countAudience(audience);
  }

  /**
   * Create a validated HTML draft announcement for preview before explicit launch.
   */
  async createDraft(
    actorId: number,
    audience: BroadcastAudience,
    rawBodyHtml: string,
  ): Promise<Broadcast> {
    await this.userMgmt.assertSuperAdmin(actorId);
    if (!VALID_AUDIENCES.has(audience)) {
      throw new DomainError('VALIDATION', 'Invalid broadcast target audience.');
    }
    const body = rawBodyHtml.trim();
    if (!body) {
      throw new DomainError('VALIDATION', 'Announcement text cannot be empty.');
    }
    const htmlCheck = validateTelegramHtml(body, 4000);
    if (!htmlCheck.valid) {
      throw new DomainError('VALIDATION', `Invalid Telegram HTML: ${htmlCheck.error}`);
    }

    const totalRecipients = await this.broadcasts.countAudience(audience);
    const draft = await this.broadcasts.createDraft({
      createdBy: actorId,
      targetAudience: audience,
      bodyHtml: body,
      totalRecipients,
    });

    await this.audit.record({
      actorId,
      action: 'broadcast.draft_created',
      targetType: 'broadcast',
      targetId: String(draft.id),
      details: { audience, totalRecipients, length: body.length },
    });

    return draft;
  }

  /**
   * Launch a draft announcement into the durable flood-safe background job queue.
   * Priority 200 ensures live Q&A (10) and scheduled posts (50) are never starved.
   */
  async launchBroadcast(actorId: number, broadcastId: number): Promise<Broadcast> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const existing = await this.broadcasts.getById(broadcastId);
    if (!existing) throw new DomainError('NOT_FOUND', `Broadcast #${broadcastId} not found.`);
    if (existing.status !== 'draft') {
      throw new DomainError(
        'CONFLICT',
        `Broadcast #${broadcastId} cannot be launched from status "${existing.status}".`,
      );
    }

    const freshTotal = await this.broadcasts.countAudience(existing.targetAudience);
    const queued = await this.broadcasts.markQueued(existing.id, freshTotal);
    if (!queued) {
      throw new DomainError('CONFLICT', `Broadcast #${broadcastId} was already launched.`);
    }

    if (freshTotal === 0) {
      const done = (await this.broadcasts.markCompleted(existing.id)) ?? queued;
      await this.audit.record({
        actorId,
        action: 'broadcast.completed',
        targetType: 'broadcast',
        targetId: String(existing.id),
        details: { totalRecipients: 0 },
      });
      return done;
    }

    await this.jobs.enqueue(
      'broadcast.step',
      { broadcastId: existing.id },
      {
        priority: 200,
        idempotencyKey: `bcast:${existing.id}`,
        concurrencyKey: `broadcast:${existing.id}`,
      },
    );

    await this.audit.record({
      actorId,
      action: 'broadcast.launched',
      targetType: 'broadcast',
      targetId: String(existing.id),
      details: { audience: existing.targetAudience, totalRecipients: freshTotal },
    });

    return queued;
  }

  /** Cancel a draft, queued, or in-flight running broadcast cleanly. */
  async cancelBroadcast(actorId: number, broadcastId: number): Promise<Broadcast> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const existing = await this.broadcasts.getById(broadcastId);
    if (!existing) throw new DomainError('NOT_FOUND', `Broadcast #${broadcastId} not found.`);
    const cancelled = await this.broadcasts.cancel(broadcastId);
    if (!cancelled) {
      throw new DomainError(
        'CONFLICT',
        `Broadcast #${broadcastId} is already "${existing.status}" and cannot be cancelled.`,
      );
    }
    await this.audit.record({
      actorId,
      action: 'broadcast.cancelled',
      targetType: 'broadcast',
      targetId: String(broadcastId),
      details: {
        previousStatus: existing.status,
        sentSoFar: cancelled.sentCount,
        totalRecipients: cancelled.totalRecipients,
      },
    });
    return cancelled;
  }

  /**
   * Execute one bounded flood-safe wave of a broadcast using keyset cursor pagination.
   * On Telegram `429 retry_after`, checkpoints cursor BEFORE the throttled user and
   * reschedules cleanly with zero duplicate deliveries.
   */
  async processBatch(
    broadcastId: number,
    reschedule: (delaySeconds: number) => Promise<void>,
    batchSize = DEFAULT_BROADCAST_BATCH_SIZE,
  ): Promise<BroadcastStepResult> {
    const current = await this.broadcasts.getById(broadcastId);
    if (
      !current ||
      current.status === 'cancelled' ||
      current.status === 'completed' ||
      current.status === 'draft' ||
      current.status === 'failed'
    ) {
      return { status: 'stopped', sent: 0, blocked: 0, failed: 0 };
    }

    await this.broadcasts.markRunning(current.id);

    const userIds = await this.broadcasts.listRecipientBatch(
      current.targetAudience,
      current.lastCursorUserId,
      batchSize,
    );

    if (userIds.length === 0) {
      const done = await this.broadcasts.markCompleted(current.id);
      if (done) {
        await this.finishBroadcast(done);
      }
      return { status: 'completed', sent: 0, blocked: 0, failed: 0 };
    }

    let sent = 0;
    let blocked = 0;
    let failed = 0;
    let cursor = current.lastCursorUserId;
    let lastError: string | null = null;

    for (const uid of userIds) {
      try {
        await this.api.call('sendMessage', {
          chat_id: uid,
          text: current.bodyHtml,
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        });
        sent++;
        cursor = uid;
      } catch (err) {
        if (err instanceof TelegramApiError) {
          if (err.code === 429 && err.retryAfter) {
            const delay = Math.max(1, err.retryAfter + 1);
            // Checkpoint progress STRICTLY BEFORE the throttled recipient so they are retried without duplicates!
            await this.broadcasts.recordBatchProgress(current.id, {
              cursorUserId: cursor,
              sent,
              blocked,
              failed,
              lastError: `Telegram 429 retry_after=${err.retryAfter}s`,
            });
            this.logger.warn('broadcast.rate_limited', {
              broadcastId: current.id,
              cursor,
              retryAfter: delay,
            });
            await reschedule(delay);
            return { status: 'rate_limited', sent, blocked, failed, retryAfter: delay };
          }
          if (isPermanentUnreachableError(err)) {
            blocked++;
            cursor = uid;
            continue;
          }
          failed++;
          cursor = uid;
          lastError = `${err.code}: ${err.description}`;
          continue;
        }
        failed++;
        cursor = uid;
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    const updated = await this.broadcasts.recordBatchProgress(current.id, {
      cursorUserId: cursor,
      sent,
      blocked,
      failed,
      lastError,
    });

    if (userIds.length < batchSize) {
      const done = await this.broadcasts.markCompleted(current.id);
      if (done) {
        await this.finishBroadcast(done);
      }
      return { status: 'completed', sent, blocked, failed };
    }

    // Re-check cancellation flag before scheduling next wave
    if (updated?.status === 'cancelled') {
      return { status: 'stopped', sent, blocked, failed };
    }

    await reschedule(INTER_BATCH_DELAY_SECONDS);
    return { status: 'continuing', sent, blocked, failed };
  }

  private async finishBroadcast(b: Broadcast): Promise<void> {
    await this.audit.record({
      actorId: b.createdBy,
      action: 'broadcast.completed',
      targetType: 'broadcast',
      targetId: String(b.id),
      details: {
        audience: b.targetAudience,
        totalRecipients: b.totalRecipients,
        sent: b.sentCount,
        blocked: b.blockedCount,
        failed: b.failedCount,
      },
    });
    this.logger.info('broadcast.completed', {
      broadcastId: b.id,
      sent: b.sentCount,
      blocked: b.blockedCount,
      failed: b.failedCount,
    });
  }
}
