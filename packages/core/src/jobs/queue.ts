import type { Clock, JobKicker, SqlDriver } from '../ports.js';

export type JobStatus = 'queued' | 'running' | 'done' | 'dead';

export interface Job {
  id: number;
  kind: string;
  payload: unknown;
  status: JobStatus;
  priority: number;
  runAt: number;
  attempts: number;
  maxAttempts: number;
  leaseToken: string | null;
  concurrencyKey: string | null;
}

export interface EnqueueOptions {
  /** Absolute unix seconds. Takes precedence over delaySeconds. */
  runAt?: number;
  delaySeconds?: number;
  /** Lower runs first. Default 100. */
  priority?: number;
  maxAttempts?: number;
  /** De-duplicates enqueues: a second enqueue with the same key is a no-op. */
  idempotencyKey?: string;
  /** Jobs sharing a key are (best-effort) not run concurrently, e.g. "channel:42". */
  concurrencyKey?: string;
}

interface JobRow {
  id: number;
  kind: string;
  payload: string;
  status: JobStatus;
  priority: number;
  run_at: number;
  attempts: number;
  max_attempts: number;
  lease_token: string | null;
  concurrency_key: string | null;
}

function toJob(r: JobRow): Job {
  let payload: unknown = null;
  try {
    payload = JSON.parse(r.payload);
  } catch {
    payload = null;
  }
  return {
    id: Number(r.id),
    kind: r.kind,
    payload,
    status: r.status,
    priority: Number(r.priority),
    runAt: Number(r.run_at),
    attempts: Number(r.attempts),
    maxAttempts: Number(r.max_attempts),
    leaseToken: r.lease_token,
    concurrencyKey: r.concurrency_key,
  };
}

/**
 * Durable, database-backed job queue with leases.
 *
 * Semantics: at-least-once. A job whose worker dies is re-claimed after its lease
 * expires, so handlers MUST be idempotent. Completion is fenced by lease token so a
 * stale worker can never overwrite the result of a newer attempt.
 *
 * Works unchanged on SQLite, PostgreSQL and Telegram Serverless (single statements only).
 */
export class JobQueue {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
    private readonly kicker?: JobKicker,
  ) {}

  async enqueue(
    kind: string,
    payload: unknown = {},
    opts: EnqueueOptions = {},
  ): Promise<number | null> {
    const now = this.clock.now();
    const runAt = opts.runAt ?? now + (opts.delaySeconds ?? 0);
    const rows = await this.db.run(
      `INSERT INTO jobs (kind, payload, status, priority, run_at, attempts, max_attempts,
         idempotency_key, concurrency_key, created_at, updated_at)
       VALUES (?, ?, 'queued', ?, ?, 0, ?, ?, ?, ?, ?)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING id`,
      [
        kind,
        JSON.stringify(payload ?? {}),
        opts.priority ?? 100,
        runAt,
        opts.maxAttempts ?? 5,
        opts.idempotencyKey ?? null,
        opts.concurrencyKey ?? null,
        now,
        now,
      ],
    );
    const id = rows.rows[0]?.id;
    if (id === undefined) return null; // duplicate idempotency key
    if (this.kicker) {
      // Best effort: correctness never depends on the kick.
      await this.kicker.kick(Math.max(0, runAt - now)).catch(() => undefined);
    }
    return Number(id);
  }

  /** Claim up to `limit` due jobs (or jobs with expired leases) for `leaseSeconds`. */
  async claim(limit: number, leaseSeconds: number): Promise<Job[]> {
    const now = this.clock.now();
    const token = crypto.randomUUID();
    const lock = this.db.dialect === 'postgres' ? ' FOR UPDATE SKIP LOCKED' : '';
    // The predicate is repeated on the outer UPDATE so that, on PostgreSQL, a row
    // claimed concurrently by another worker is re-checked after the row lock.
    const due = `((status = 'queued' AND run_at <= ?) OR (status = 'running' AND lease_until < ?))`;
    const dueJ = `((j.status = 'queued' AND j.run_at <= ?) OR (j.status = 'running' AND j.lease_until < ?))`;
    const res = await this.db.run(
      `UPDATE jobs
          SET status = 'running', attempts = attempts + 1, lease_until = ?, lease_token = ?, updated_at = ?
        WHERE id IN (
              SELECT id FROM jobs j
               WHERE ${dueJ}
                 AND (j.concurrency_key IS NULL OR NOT EXISTS (
                       SELECT 1 FROM jobs r
                        WHERE r.concurrency_key = j.concurrency_key
                          AND r.status = 'running' AND r.lease_until >= ? AND r.id <> j.id))
               ORDER BY j.priority, j.run_at, j.id
               LIMIT ?${lock})
          AND ${due}
      RETURNING id, kind, payload, status, priority, run_at, attempts, max_attempts, lease_token, concurrency_key`,
      [now + leaseSeconds, token, now, now, now, now, limit, now, now],
    );
    return (res.rows as unknown as JobRow[])
      .map(toJob)
      .sort((a, b) => a.priority - b.priority || a.id - b.id);
  }

  async complete(job: Job): Promise<boolean> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE jobs SET status = 'done', finished_at = ?, updated_at = ?, lease_until = NULL, last_error = NULL
        WHERE id = ? AND lease_token = ? AND status = 'running'`,
      [now, now, job.id, job.leaseToken],
    );
    return res.rowsAffected === 1;
  }

  /** Re-queue for another attempt at `retryAt`, or bury the job if attempts are exhausted. */
  async fail(job: Job, error: string, retryAt: number | null): Promise<'retry' | 'dead' | 'stale'> {
    const now = this.clock.now();
    const dead = retryAt === null || job.attempts >= job.maxAttempts;
    const res = await this.db.run(
      `UPDATE jobs SET status = ?, run_at = ?, last_error = ?, updated_at = ?, lease_until = NULL,
              finished_at = ?
        WHERE id = ? AND lease_token = ? AND status = 'running'`,
      [
        dead ? 'dead' : 'queued',
        dead ? job.runAt : retryAt,
        error.slice(0, 2000),
        now,
        dead ? now : null,
        job.id,
        job.leaseToken,
      ],
    );
    if (res.rowsAffected !== 1) return 'stale';
    return dead ? 'dead' : 'retry';
  }

  /** Re-schedule a job that completed a step and wants to continue later (does not count as failure). */
  async reschedule(job: Job, runAt: number, payload?: unknown): Promise<boolean> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE jobs SET status = 'queued', run_at = ?, attempts = 0, payload = COALESCE(?, payload),
              updated_at = ?, lease_until = NULL
        WHERE id = ? AND lease_token = ? AND status = 'running'`,
      [runAt, payload === undefined ? null : JSON.stringify(payload), now, job.id, job.leaseToken],
    );
    return res.rowsAffected === 1;
  }

  async stats(): Promise<Record<JobStatus, number>> {
    const rows = await this.db.all<{ status: JobStatus; n: number }>(
      'SELECT status, COUNT(*) AS n FROM jobs GROUP BY status',
    );
    const out: Record<JobStatus, number> = { queued: 0, running: 0, done: 0, dead: 0 };
    for (const r of rows) out[r.status] = Number(r.n);
    return out;
  }

  /** Delete finished jobs older than `olderThanSeconds`. Bounded per call to keep runs short. */
  async purgeFinished(olderThanSeconds: number, limit = 500): Promise<number> {
    const cutoff = this.clock.now() - olderThanSeconds;
    const res = await this.db.run(
      `DELETE FROM jobs WHERE id IN (
         SELECT id FROM jobs WHERE status = 'done' AND finished_at < ? ORDER BY id LIMIT ?)`,
      [cutoff, limit],
    );
    return res.rowsAffected;
  }
}
