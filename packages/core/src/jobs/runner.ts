import type { Clock, Logger } from '../ports.js';
import type { Job, JobQueue } from './queue.js';

/** Throw from a handler to control retry behavior explicitly. */
export class JobRetryError extends Error {
  constructor(
    message: string,
    /** Explicit delay in seconds (e.g. Telegram retry_after). `null` = permanent failure (dead-letter). */
    readonly retryAfterSeconds: number | null,
  ) {
    super(message);
    this.name = 'JobRetryError';
  }
}

export interface JobContext {
  job: Job;
  /** Re-schedule the job for a later continuation step without counting as an error. */
  reschedule(delaySeconds: number, nextPayload?: unknown): Promise<void>;
}

export type JobHandler = (payload: unknown, ctx: JobContext) => Promise<void>;

export interface TickOptions {
  batchSize?: number;
  leaseSeconds?: number;
  baseBackoffSeconds?: number;
  maxBackoffSeconds?: number;
}

export interface TickResult {
  claimed: number;
  completed: number;
  retried: number;
  dead: number;
  rescheduled: number;
}

/**
 * Bounded job dispatcher. Designed so one call to `tick()` is safe inside a
 * short-lived serverless invocation, while a long-running Node worker simply
 * calls `tick()` in a loop.
 */
export class JobRunner {
  private readonly handlers = new Map<string, JobHandler>();

  constructor(
    private readonly queue: JobQueue,
    private readonly clock: Clock,
    private readonly logger: Logger,
  ) {}

  register(kind: string, handler: JobHandler): this {
    if (this.handlers.has(kind)) throw new Error(`Duplicate job handler: ${kind}`);
    this.handlers.set(kind, handler);
    return this;
  }

  async tick(opts: TickOptions = {}): Promise<TickResult> {
    const batchSize = opts.batchSize ?? 10;
    const leaseSeconds = opts.leaseSeconds ?? 120;
    const baseBackoff = opts.baseBackoffSeconds ?? 15;
    const maxBackoff = opts.maxBackoffSeconds ?? 3600;

    const jobs = await this.queue.claim(batchSize, leaseSeconds);
    const result: TickResult = {
      claimed: jobs.length,
      completed: 0,
      retried: 0,
      dead: 0,
      rescheduled: 0,
    };

    for (const job of jobs) {
      const handler = this.handlers.get(job.kind);
      if (!handler) {
        await this.queue.fail(job, `No handler registered for job kind "${job.kind}"`, null);
        this.logger.error('job.unknown_kind', { jobId: job.id, kind: job.kind });
        result.dead++;
        continue;
      }

      let wasRescheduled = false;
      const ctx: JobContext = {
        job,
        reschedule: async (delaySeconds, nextPayload) => {
          const ok = await this.queue.reschedule(
            job,
            this.clock.now() + Math.max(0, Math.floor(delaySeconds)),
            nextPayload,
          );
          if (ok) wasRescheduled = true;
        },
      };

      try {
        await handler(job.payload, ctx);
        if (wasRescheduled) {
          result.rescheduled++;
        } else {
          await this.queue.complete(job);
          result.completed++;
        }
      } catch (err) {
        if (wasRescheduled) {
          result.rescheduled++;
          continue;
        }
        const message = err instanceof Error ? err.message : String(err);
        let retryAt: number | null;
        if (err instanceof JobRetryError) {
          retryAt =
            err.retryAfterSeconds === null
              ? null
              : this.clock.now() + Math.max(1, Math.ceil(err.retryAfterSeconds));
        } else {
          retryAt = this.clock.now() + computeBackoff(job.attempts, baseBackoff, maxBackoff);
        }
        const outcome = await this.queue.fail(job, message, retryAt);
        if (outcome === 'dead') {
          result.dead++;
          this.logger.error('job.dead', {
            jobId: job.id,
            kind: job.kind,
            attempts: job.attempts,
            error: message,
          });
        } else if (outcome === 'retry') {
          result.retried++;
          this.logger.warn('job.retry', {
            jobId: job.id,
            kind: job.kind,
            attempts: job.attempts,
            retryAt,
            error: message,
          });
        }
      }
    }

    return result;
  }
}

export function computeBackoff(attempt: number, baseSeconds: number, maxSeconds: number): number {
  const exp = Math.min(maxSeconds, baseSeconds * 2 ** Math.max(0, attempt - 1));
  // Small deterministic-free jitter in [0.8, 1.2] using WebCrypto (no Math.random bias).
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  const jitter = 0.8 + (buf[0]! / 0xffffffff) * 0.4;
  return Math.max(1, Math.min(maxSeconds, Math.round(exp * jitter)));
}
