import type { Message } from '@grammyjs/types';
import {
  createApp,
  createConsoleLogger,
  type HttpFetch,
  migrate,
  SecretBox,
} from '@opengenerate/core';
import { describe, expect, it } from 'vitest';
import { SqliteDriver } from '../../node/src/drivers/sqlite.js';

function fakeClock(start = 1_770_000_000) {
  let t = start;
  return {
    now: () => t,
    advance: (sec: number) => {
      t += sec;
    },
  };
}

describe('Phase 9 Load, Concurrency, Priority & Backpressure Verification', () => {
  it('executes 300 concurrent jobs across 15 channels with strict per-channel concurrencyKey serialization and zero duplicates', async () => {
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());

    const app = createApp({
      db,
      clock,
      logger: createConsoleLogger('error'),
      fetch: async () => ({
        status: 200,
        ok: true,
        url: 'https://example.com',
        headers: { get: () => null },
        text: async () => '',
        json: async () => ({}) as never,
      }),
      api: { call: async () => true } as never,
    });

    const activeByChannel = new Map<number, number>();
    let maxObservedOverlap = 0;
    const executedJobSeqs = new Set<number>();
    let duplicateExecutions = 0;

    app.runner.register('load.work', async (payload) => {
      const { channel, seq } = payload as { channel: number; seq: number };
      const cur = (activeByChannel.get(channel) ?? 0) + 1;
      activeByChannel.set(channel, cur);
      if (cur > maxObservedOverlap) maxObservedOverlap = cur;
      // Yield across microtask boundary to expose any concurrent race
      await Promise.resolve();
      if (executedJobSeqs.has(seq)) duplicateExecutions++;
      executedJobSeqs.add(seq);
      activeByChannel.set(channel, (activeByChannel.get(channel) ?? 1) - 1);
    });

    const TOTAL_JOBS = 300;
    for (let i = 0; i < TOTAL_JOBS; i++) {
      const channel = (i % 15) + 1;
      await app.jobs.enqueue(
        'load.work',
        { channel, seq: i },
        { concurrencyKey: `ch:${channel}`, idempotencyKey: `load:${i}`, priority: 50 },
      );
    }

    // Drain with 8 parallel workers ticking concurrently
    const startedMs = Date.now();
    for (let round = 0; round < 60; round++) {
      const results = await Promise.all(
        Array.from({ length: 8 }, () => app.tickJobs({ batchSize: 10, leaseSeconds: 60 })),
      );
      const totalClaimed = results.reduce((sum, r) => sum + r.claimed, 0);
      if (totalClaimed === 0) break;
    }
    const elapsedMs = Date.now() - startedMs;

    expect(executedJobSeqs.size).toBe(TOTAL_JOBS);
    expect(duplicateExecutions).toBe(0);
    expect(maxObservedOverlap).toBe(1); // Strict per-channel serialization!
    expect(elapsedMs).toBeLessThan(10_000);

    const stats = await app.jobs.stats();
    expect(stats.done).toBe(TOTAL_JOBS);
    expect(stats.queued).toBe(0);
    expect(stats.running).toBe(0);
    expect(stats.dead).toBe(0);

    await db.close();
  });

  it('maintains exact wallet ledger balance and daily quota limits under 50-way concurrency', async () => {
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());

    const app = createApp({
      db,
      clock,
      logger: createConsoleLogger('error'),
      fetch: async () => ({
        status: 200,
        ok: true,
        url: 'https://example.com',
        headers: { get: () => null },
        text: async () => '',
        json: async () => ({}) as never,
      }),
      superAdminIds: [1],
      api: { call: async () => true } as never,
    });

    await app.users.upsertFromTelegram({ id: 1, firstName: 'Root', isBootstrapSuperAdmin: true });
    await app.users.upsertFromTelegram({ id: 42, firstName: 'StressUser' });
    await app.plans.ensureDefaultPlans(); // Default Free plan has dailyAiRequests = 15

    // 50 concurrent quota requests against a hard daily limit of 15
    const quotaResults = await Promise.all(
      Array.from({ length: 50 }, () => app.plans.consumeDailyQuota(42, 'ai_requests', 1)),
    );
    expect(quotaResults.filter((r) => r.allowed)).toHaveLength(15);
    expect(quotaResults.filter((r) => !r.allowed)).toHaveLength(35);

    // Seed wallet with 1000 credits, then fire 30 concurrent debits of 50 (only 20 can succeed!)
    await app.wallet.adminAdjust(1, 42, 1000, 'Initial seed');
    const debitResults = await Promise.allSettled(
      Array.from({ length: 30 }, (_, i) =>
        app.wallet.debit(42, 50, 'purchase', `stress-debit-${i}`, { note: `Item ${i}` }),
      ),
    );
    const succeeded = debitResults.filter((r) => r.status === 'fulfilled').length;
    const rejected = debitResults.filter((r) => r.status === 'rejected').length;
    expect(succeeded).toBe(20);
    expect(rejected).toBe(10);
    expect(await app.wallet.getBalance(42)).toBe(0);

    await db.close();
  });

  it('enforces priority isolation: live Q&A (10) executes ahead of scheduled posts (50) and broadcasts (200) with zero duplicates', async () => {
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());

    const executionOrder: string[] = [];
    const broadcastSentTo = new Map<number, number>();
    let nextTgId = 5000;

    const mockFetch: HttpFetch = async () => ({
      status: 200,
      ok: true,
      url: 'https://llm.example.com/v1/chat/completions',
      headers: { get: () => 'application/json' },
      text: async () =>
        JSON.stringify({
          choices: [{ message: { content: '<b>Fast QA Reply</b>' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 40, completion_tokens: 10 },
        }),
      json: async () => ({}) as never,
    });

    const app = createApp({
      db,
      clock,
      logger: createConsoleLogger('error'),
      fetch: mockFetch,
      secretBox: SecretBox.fromBase64Key(Buffer.alloc(32, 7).toString('base64')),
      superAdminIds: [1],
      api: {
        call: async (method: string, params?: Record<string, unknown>) => {
          if (method === 'getMe') {
            return { id: 999, is_bot: true, first_name: 'OG', username: 'og_stress_bot' };
          }
          if (method === 'getChat') {
            return {
              id: -100111,
              type: 'channel',
              title: 'Priority Channel',
              linked_chat_id: -100222,
            };
          }
          if (method === 'getChatMember') {
            if (Number(params?.user_id) === 999) {
              return { status: 'administrator', can_post_messages: true };
            }
            return { status: 'creator' };
          }
          if (method === 'sendMessage') {
            const chatId = Number(params?.chat_id);
            if (chatId === -100222) {
              executionOrder.push('qa');
            } else if (chatId === -100111) {
              executionOrder.push('post');
            } else {
              executionOrder.push('broadcast');
              broadcastSentTo.set(chatId, (broadcastSentTo.get(chatId) ?? 0) + 1);
            }
            return { message_id: nextTgId++ };
          }
          return true;
        },
      } as never,
    });

    await app.users.upsertFromTelegram({ id: 1, firstName: 'Root', isBootstrapSuperAdmin: true });
    await app.users.setLocale(1, 'en');
    await app.plans.ensureDefaultPlans();
    const proPlan = (await app.plans.listPublicPlans()).find((p) => p.slug === 'pro')!;
    await app.plans.activatePlanForUser(1, proPlan.id);

    // Seed 59 more users (60 total broadcast recipients)
    for (let i = 1; i <= 59; i++) {
      await app.users.upsertFromTelegram({ id: 2000 + i, firstName: `Member${i}` });
      await app.users.setLocale(2000 + i, 'en');
    }

    // Setup AI provider + channel with Q&A enabled + published post + 3 scheduled posts
    const prov = await app.ai.createProvider(1, {
      scope: 'public',
      name: 'Fast LLM',
      adapter: 'openai_compat',
      baseUrl: 'https://llm.example.com/v1',
      apiKey: 'sk-load',
    });
    await app.ai.addModel(1, prov.id, { modelId: 'fast-qa', role: 'qa' });
    const { channel } = await app.channels.registerChannel(1, -100111);
    await app.channels.updateContentConfig(1, channel.id, { qaEnabled: true });
    const src = await app.sources.createSource(1, channel.id, {
      name: 'Feed',
      kind: 'rss',
      url: 'https://feed.example.com/rss',
    });

    // Published post #10 for Q&A + 3 scheduled posts for publishing
    for (let k = 1; k <= 4; k++) {
      const ins = await app.contentItems.insertIfNew({
        channelId: channel.id,
        sourceId: src.id,
        externalId: `ext-${k}`,
        dedupeHash: `prio-dh-${k}`,
        contentHash: `prio-ch-${k}`,
        canonicalUrl: `https://feed.example.com/${k}`,
        title: `Post ${k}`,
        bodyText: `Article body ${k}`,
        summary: null,
        author: null,
        publishedAt: clock.now(),
        media: [],
        tags: [],
      });
      const p = await app.posts.createIfAbsent({
        channelId: channel.id,
        contentItemId: ins.item!.id,
        status: 'scheduled',
        title: `Post ${k}`,
        bodyHtml: `Body ${k}`,
        summary: null,
        category: 'Tech',
        hashtags: ['#Tech'],
        relevanceScore: 90,
        isAd: false,
        adReason: null,
        mediaType: null,
        mediaUrl: null,
        sourceUrl: ins.item!.canonicalUrl,
        renderedHtml: `<b>Post ${k}</b>\n\nBody ${k}`,
        scheduledFor: clock.now(),
        aiProviderId: prov.id,
        aiModelId: 'fast-qa',
      });
      if (k === 1) {
        await app.posts.markPublished(p.post.id, 10);
      }
    }

    // Enqueue Broadcast FIRST (priority 200), then schedule Posts (priority 50), then Q&A LAST (priority 10)
    const bcast = await app.broadcasts.createDraft(1, 'all', '<b>Big Announcement</b>');
    await app.broadcasts.launchBroadcast(1, bcast.id);
    await app.schedulePipeline(10);

    for (let q = 1; q <= 2; q++) {
      await app.qa.handleGroupMessage({
        message_id: 900 + q,
        date: clock.now(),
        chat: { id: -100222, type: 'supergroup', title: 'Comments' },
        from: { id: 3000 + q, is_bot: false, first_name: `Reader${q}` },
        text: `OpenGenerate Question ${q}?`,
        reply_to_message: {
          message_id: 899,
          date: clock.now(),
          chat: { id: -100222, type: 'supergroup', title: 'Comments' },
          is_automatic_forward: true,
          forward_origin: {
            type: 'channel',
            date: clock.now(),
            chat: { id: -100111, type: 'channel', title: 'Priority Channel' },
            message_id: 10,
          },
          text: 'Post 1',
        },
      } as unknown as Message);
    }

    // First small tick (batchSize: 2) MUST serve the 2 high-priority Q&A jobs BEFORE posts & broadcast!
    await app.tickJobs({ batchSize: 2 });
    expect(executionOrder).toEqual(['qa', 'qa']);

    // Drain remaining posts & all 3 waves of the 60-user broadcast
    for (let step = 0; step < 10; step++) {
      clock.advance(2);
      await app.tickJobs({ batchSize: 10 });
    }

    expect(executionOrder.filter((x) => x === 'qa')).toHaveLength(2);
    expect(executionOrder.filter((x) => x === 'post')).toHaveLength(3);
    expect(broadcastSentTo.size).toBe(60);
    for (const count of broadcastSentTo.values()) {
      expect(count).toBe(1);
    }
    expect((await app.broadcasts.getBroadcast(1, bcast.id)).status).toBe('completed');

    await db.close();
  });
});
