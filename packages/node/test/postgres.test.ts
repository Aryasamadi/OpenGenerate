import { JobQueue, migrate, UserRepository } from '@channel-pilot/core';
import { describe, expect, it } from 'vitest';
import { PostgresDriver } from '../src/drivers/postgres.js';

const PG_URL = process.env.TEST_DATABASE_URL;

describe.skipIf(!PG_URL)('PostgreSQL driver contract', () => {
  it('applies migrations, upserts users, and claims/completes jobs with SKIP LOCKED', async () => {
    const db = new PostgresDriver(PG_URL!);
    try {
      const clock = { now: () => 1_700_000_000 };
      await migrate(db, clock.now());
      await db.ping();

      const users = new UserRepository(db, clock);
      const u = await users.upsertFromTelegram({
        id: 1001,
        firstName: 'PGTest',
        isBootstrapSuperAdmin: true,
      });
      expect(u.role).toBe('super_admin');

      const queue = new JobQueue(db, clock);
      const jobId = await queue.enqueue(
        'pg.test',
        { ok: true },
        { idempotencyKey: `pg-${Date.now()}` },
      );
      expect(jobId).not.toBeNull();

      const claimed = await queue.claim(5, 60);
      const mine = claimed.find((j) => j.id === jobId);
      expect(mine).toBeDefined();
      expect(await queue.complete(mine!)).toBe(true);
    } finally {
      await db.close();
    }
  });
});
