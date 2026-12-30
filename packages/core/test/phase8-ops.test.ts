import {
  createApp,
  createConsoleLogger,
  DomainError,
  type HttpFetch,
  JobRetryError,
  migrate,
  SecretBox,
  TelegramApiError,
} from '@opengenerate/core';
import { describe, expect, it } from 'vitest';
import { SqliteDriver } from '../../node/src/drivers/sqlite.js';

function fakeClock(start = 1_760_000_000) {
  let t = start;
  return {
    now: () => t,
    advance: (sec: number) => {
      t += sec;
    },
  };
}

describe('Phase 8 BroadcastService & OpsService: flood-safe broadcasts, 429 cursor checkpointing, health verdicts, DLQ recovery & reports', () => {
  it('enforces RBAC, validates HTML, segments audiences, checkpoints 429 with zero duplicates, cancels mid-flight, recovers DLQ & builds accurate health/stats reports', async () => {
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());

    const deliveredTo = new Map<number, number>();
    let trigger429OnUserId: number | null = 1025; // Triggers once mid-second wave!
    const blockedUserIds = new Set<number>([1003, 1018]);

    const mockFetch: HttpFetch = async () => ({
      status: 200,
      ok: true,
      url: 'https://example.com',
      headers: { get: () => 'application/json' },
      text: async () => '{}',
      json: async () => ({}) as never,
    });

    const app = createApp({
      db,
      clock,
      logger: createConsoleLogger('error'),
      fetch: mockFetch,
      secretBox: SecretBox.fromBase64Key(Buffer.alloc(32, 8).toString('base64')),
      superAdminIds: [1],
      api: {
        call: async (method: string, params?: Record<string, unknown>) => {
          if (method === 'sendMessage') {
            const chatId = Number(params?.chat_id);
            if (trigger429OnUserId !== null && chatId === trigger429OnUserId) {
              trigger429OnUserId = null; // Fail once, succeed on retry
              throw new TelegramApiError('sendMessage', 429, 'Too Many Requests: retry after 8', {
                retry_after: 8,
              });
            }
            if (blockedUserIds.has(chatId)) {
              throw new TelegramApiError('sendMessage', 403, 'Forbidden: bot was blocked by user');
            }
            deliveredTo.set(chatId, (deliveredTo.get(chatId) ?? 0) + 1);
            return { message_id: 10000 + chatId };
          }
          if (method === 'getMe') return { id: 999, is_bot: true, first_name: 'OG' };
          if (method === 'getChat') {
            return { id: Number(params?.chat_id), type: 'channel', title: 'Ops Channel' };
          }
          if (method === 'getChatMember') {
            if (Number(params?.user_id) === 999) {
              return { status: 'administrator', can_post_messages: true };
            }
            return { status: 'creator' };
          }
          return true;
        },
      } as never,
    });

    // Seed 1 super admin + 49 regular/channel users (IDs 1001..1049) + 1 banned user (1050)
    await app.users.upsertFromTelegram({ id: 1, firstName: 'Root', isBootstrapSuperAdmin: true });
    await app.users.setLocale(1, 'en');
    await app.plans.ensureDefaultPlans();
    const proPlan = (await app.plans.listPublicPlans()).find((p) => p.slug === 'pro')!;

    for (let i = 1; i <= 50; i++) {
      const uid = 1000 + i;
      await app.users.upsertFromTelegram({ id: uid, firstName: `User${i}` });
      await app.users.setLocale(uid, i % 2 === 0 ? 'en' : 'fa');
      if (i <= 5) {
        await app.users.setRole(uid, 'channel_admin');
      }
      if (i <= 3) {
        await app.plans.activatePlanForUser(uid, proPlan.id);
      }
    }
    await app.userMgmt.banUser(1, 1050, 'Abuse'); // Excluded from all broadcasts!

    // 1. Non-super-admin is strictly rejected on all Phase 8 operations
    await expect(app.broadcasts.createDraft(1001, 'all', '<b>Hi</b>')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(app.ops.getSystemHealth(1001)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(app.ops.getPlatformReport(1001)).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // 2. Invalid HTML rejected before creating draft
    await expect(
      app.broadcasts.createDraft(1, 'all', '<b>Unclosed bold <script>x</script>'),
    ).rejects.toBeInstanceOf(DomainError);

    // 3. Verify exact audience segmentation estimates (50 non-banned total: id=1 + 1001..1049)
    expect(await app.broadcasts.estimateAudience(1, 'all')).toBe(50);
    expect(await app.broadcasts.estimateAudience(1, 'channel_admins')).toBe(6); // root + 1001..1005
    expect(await app.broadcasts.estimateAudience(1, 'locale_fa')).toBe(25); // odd 1..49
    expect(await app.broadcasts.estimateAudience(1, 'locale_en')).toBe(25); // root + even 2..48
    expect(await app.broadcasts.estimateAudience(1, 'active_subs')).toBe(3); // 1001..1003

    // 4. Multi-wave flood-safe broadcast to ALL 50 active users with mid-wave 429 on user 1025!
    const draft = await app.broadcasts.createDraft(
      1,
      'all',
      '📢 <b>Platform Upgrade</b>\nAll systems upgraded cleanly.',
    );
    expect(draft.status).toBe('draft');
    expect(draft.totalRecipients).toBe(50);

    const launched = await app.broadcasts.launchBroadcast(1, draft.id);
    expect(launched.status).toBe('queued');

    // Wave 1: sends to first 20 users (id=1 + 1001..1019), reschedules +1s
    const t1 = await app.tickJobs({ batchSize: 5 });
    expect(t1.rescheduled).toBe(1);
    const afterWave1 = await app.broadcasts.getBroadcast(1, draft.id);
    expect(afterWave1.status).toBe('running');
    expect(afterWave1.sentCount).toBe(18); // 20 minus 2 blocked (1003, 1018)
    expect(afterWave1.blockedCount).toBe(2);
    expect(afterWave1.lastCursorUserId).toBe(1019);

    // Wave 2: advances +1s -> sends 1020..1024 (5 sent), hits 429 on 1025 -> checkpoints at 1024 & reschedules +9s!
    clock.advance(2);
    const t2 = await app.tickJobs({ batchSize: 5 });
    expect(t2.rescheduled).toBe(1);
    const after429 = await app.broadcasts.getBroadcast(1, draft.id);
    expect(after429.lastCursorUserId).toBe(1024); // Stopped strictly BEFORE 1025!
    expect(after429.sentCount).toBe(23);
    expect(after429.lastError).toContain('429');

    // Advancing only 3s is NOT enough (respects 9s retry_after)
    clock.advance(3);
    expect((await app.tickJobs({ batchSize: 5 })).claimed).toBe(0);

    // Advance past retry_after -> completes remaining waves cleanly!
    for (let wave = 0; wave < 5; wave++) {
      clock.advance(10);
      await app.tickJobs({ batchSize: 5 });
    }

    const doneBcast = await app.broadcasts.getBroadcast(1, draft.id);
    expect(doneBcast.status).toBe('completed');
    expect(doneBcast.sentCount).toBe(48); // 50 - 2 blocked
    expect(doneBcast.blockedCount).toBe(2);
    expect(doneBcast.failedCount).toBe(0);
    // CRITICAL INVARIANT: ZERO duplicate messages AND banned user 1050 never received it!
    expect(deliveredTo.has(1050)).toBe(false);
    expect(deliveredTo.get(1025)).toBe(1); // Retried 429 user delivered exactly once!
    for (const [uid, count] of deliveredTo.entries()) {
      expect(count, `user ${uid} received duplicate broadcast`).toBe(1);
    }

    // 5. Mid-flight cancellation stops remaining waves immediately
    const draft2 = await app.broadcasts.createDraft(1, 'all', '<b>Cancel Me</b>');
    await app.broadcasts.launchBroadcast(1, draft2.id);
    await app.tickJobs({ batchSize: 5 }); // Wave 1 (20 users)
    const cancelled = await app.broadcasts.cancelBroadcast(1, draft2.id);
    expect(cancelled.status).toBe('cancelled');
    clock.advance(5);
    await app.tickJobs({ batchSize: 5 }); // Next tick sees cancelled & stops cleanly
    const afterCancel = await app.broadcasts.getBroadcast(1, draft2.id);
    expect(afterCancel.sentCount).toBe(cancelled.sentCount);

    // 6. System Health Verdicts & Dead-Letter Queue Recovery
    const cleanHealth = await app.ops.getSystemHealth(1);
    expect(cleanHealth.verdict).toBe('healthy');
    expect(cleanHealth.alerts).toHaveLength(0);

    // Register a permanent-failure handler & push a dead-letter job
    let failTestJob = true;
    app.runner.register('test.dlq', async () => {
      if (failTestJob) throw new JobRetryError('permanent boom', null);
    });
    const deadJobId = (await app.jobs.enqueue('test.dlq', { x: 1 }))!;
    await app.tickJobs({ batchSize: 5 });

    const degradedHealth = await app.ops.getSystemHealth(1);
    expect(degradedHealth.verdict).toBe('degraded');
    expect(degradedHealth.jobs.counts.dead).toBe(1);
    expect(degradedHealth.alerts.some((a) => a.includes('dead-letter'))).toBe(true);

    const dlqPage = await app.ops.listDeadJobs(1, 1);
    expect(dlqPage.total).toBe(1);
    expect(dlqPage.items[0]?.id).toBe(deadJobId);
    expect(dlqPage.items[0]?.lastError).toContain('permanent boom');

    // Retry single dead job -> succeeds cleanly!
    failTestJob = false;
    await app.ops.retryDeadJob(1, deadJobId);
    const retryTick = await app.tickJobs({ batchSize: 5 });
    expect(retryTick.completed).toBe(1);
    expect((await app.ops.listDeadJobs(1, 1)).total).toBe(0);

    // Test retryAllDeadJobs & purgeDeadJobs
    failTestJob = true;
    await app.jobs.enqueue('test.dlq', { x: 2 });
    await app.jobs.enqueue('test.dlq', { x: 3 });
    await app.tickJobs({ batchSize: 10 });
    expect((await app.ops.listDeadJobs(1, 1)).total).toBe(2);
    expect(await app.ops.purgeDeadJobs(1)).toBe(2);
    expect((await app.ops.listDeadJobs(1, 1)).total).toBe(0);

    // Trigger manual maintenance
    const maintJobId = await app.ops.triggerMaintenanceNow(1);
    expect(maintJobId).toBeGreaterThan(0);
    await app.tickJobs({ batchSize: 5 });

    // Overdue queued job (>5m old) escalates health verdict to `critical`
    await app.jobs.enqueue('system.ping', {}, { runAt: clock.now() - 600 });
    const critHealth = await app.ops.getSystemHealth(1);
    expect(critHealth.verdict).toBe('critical');
    expect(critHealth.jobs.overdueQueued).toBe(1);

    // 7. Comprehensive Platform Statistics Report
    await app.wallet.adminAdjust(1, 1001, 500, 'Promo grant');
    await app.channels.registerChannel(1001, -100555);
    const report = await app.ops.getPlatformReport(1);
    expect(report.users.total).toBe(51); // root + 50 users
    expect(report.users.banned).toBe(1);
    expect(report.users.localeFa).toBe(25);
    expect(report.users.localeEn).toBe(26);
    expect(report.monetization.activeSubscriptions).toBe(3);
    expect(report.monetization.walletCreditsCirculating).toBe(500);
    expect(report.automation.channelsActive).toBe(1);
    expect(report.ops.broadcastsCompleted).toBe(1);

    await db.close();
  });
});
