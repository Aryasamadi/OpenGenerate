import {
  type BotApi,
  type BotMethod,
  type BotParams,
  type BotResult,
  createApp,
  createConsoleLogger,
  migrate,
} from '@opengenerate/core';
import { describe, expect, it } from 'vitest';
import { PostgresDriver } from '../src/drivers/postgres.js';

const PG_URL = process.env.TEST_DATABASE_URL;

const stubApi: BotApi = {
  async call<M extends BotMethod>(_method: M, _params?: BotParams<M>): Promise<BotResult<M>> {
    return true as unknown as BotResult<M>;
  },
};

const noopFetch = async () => {
  throw new Error('fetch not expected');
};

describe.skipIf(!PG_URL)('PostgreSQL driver contract (Phase 0 + Phase 1)', () => {
  it('applies migrations, runs user search/RBAC, support tickets, mandatory channels, UI texts, and SKIP LOCKED jobs', async () => {
    const db = new PostgresDriver(PG_URL!);
    try {
      const clock = { now: () => 1_700_000_000 };
      await migrate(db, clock.now());
      await db.ping();

      const app = createApp({
        db,
        api: stubApi,
        fetch: noopFetch,
        clock,
        logger: createConsoleLogger('error'),
        superAdminIds: [1001],
      });

      const admin = await app.users.upsertFromTelegram({
        id: 1001,
        firstName: 'PGAdmin',
        username: 'pg_admin',
        isBootstrapSuperAdmin: true,
      });
      expect(admin.role).toBe('super_admin');

      await app.users.upsertFromTelegram({
        id: 1002,
        firstName: 'PG%User',
        username: 'pg_user',
      });

      // Verify LIKE ESCAPE works identically on PostgreSQL
      const found = await app.userMgmt.searchUsers(1001, 'PG%');
      expect(found.map((u) => u.id)).toContain(1002);

      // Role change + pagination
      const chAdmin = await app.userMgmt.setUserRole(1001, 1002, 'channel_admin');
      expect(chAdmin.role).toBe('channel_admin');
      const page = await app.userMgmt.listUsers(1001, 'channel_admin', 1, 10);
      expect(page.items.some((u) => u.id === 1002)).toBe(true);

      // Support ticket lifecycle
      const tk = await app.support.createTicket(1002, 'PG Ticket', 'Testing Postgres ticket');
      await app.support.replyAsAdmin(1001, tk.id, 'Received on Postgres');
      const thread = await app.support.getUserTicket(1002, tk.id);
      expect(thread.ticket.status).toBe('answered');
      expect(thread.messages).toHaveLength(2);

      // Mandatory channel CRUD
      const mc = await app.mandatoryChannels.addChannel(1001, {
        chatId: '@pg_test_ch',
        localeScope: 'fa',
      });
      expect(mc.inviteUrl).toBe('https://t.me/pg_test_ch');
      await app.mandatoryChannels.removeChannel(1001, mc.id);

      // Dynamic UI text override
      await app.uiTexts.setOverride(1001, 'en', 'home_title', '<b>OpenGenerate PG</b>');
      const ov = await app.uiTexts.getOverridesMap('en');
      expect(ov.home_title).toBe('<b>OpenGenerate PG</b>');
      await app.uiTexts.resetOverride(1001, 'en', 'home_title');

      // Job queue with SKIP LOCKED
      const jobId = await app.jobs.enqueue(
        'pg.test',
        { ok: true },
        { idempotencyKey: `pg-${Date.now()}` },
      );
      expect(jobId).not.toBeNull();
      const claimed = await app.jobs.claim(5, 60);
      const mine = claimed.find((j) => j.id === jobId);
      expect(mine).toBeDefined();
      expect(await app.jobs.complete(mine!)).toBe(true);

      // Phase 2: 20-way concurrent wallet debit race on REAL PostgreSQL 16 (single-statement atomicity)
      const raceUid = 2000 + Math.floor(Math.random() * 100_000);
      await app.users.upsertFromTelegram({ id: raceUid, firstName: 'RaceUser' });
      await app.wallet.credit(raceUid, 100, 'topup', `pg-seed-${raceUid}`);
      const debits = await Promise.allSettled(
        Array.from({ length: 20 }, (_, i) =>
          app.wallet.debit(raceUid, 30, 'purchase', `pg-race-${raceUid}-${i}`),
        ),
      );
      expect(debits.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
      expect(debits.filter((r) => r.status === 'rejected')).toHaveLength(17);
      expect(await app.wallet.getBalance(raceUid)).toBe(10);

      // Phase 2: 10-way concurrent daily quota race (Free plan dailyAiRequests = 15, each takes 4 -> 3 allowed = 12)
      const quotaRuns = await Promise.all(
        Array.from({ length: 10 }, () => app.plans.consumeDailyQuota(raceUid, 'ai_requests', 4)),
      );
      expect(quotaRuns.filter((r) => r.allowed)).toHaveLength(3);
      const ent = await app.plans.getUserEntitlements(raceUid);
      expect(ent.usageToday.aiRequests).toBe(12);

      // Phase 3: channel registration & 5-way concurrent one-time transfer token redemption race on PostgreSQL 16
      const chChatId = -100_000_000 - Math.floor(Math.random() * 100_000);
      const chApp = createApp({
        db,
        api: {
          async call(method, params) {
            const p = params as Record<string, unknown> | undefined;
            if (method === 'getMe') return { id: 999, is_bot: true, first_name: 'OG' } as never;
            if (method === 'getChat') {
              return { id: chChatId, type: 'channel', title: 'PG Channel' } as never;
            }
            if (method === 'getChatMember') {
              const uid = Number(p?.user_id);
              if (uid === 999) return { status: 'administrator', can_post_messages: true } as never;
              return { status: 'creator' } as never;
            }
            return true as never;
          },
        },
        fetch: noopFetch,
        clock,
        logger: createConsoleLogger('error'),
        superAdminIds: [1001],
      });

      const recipientUid = raceUid + 1;
      await chApp.users.upsertFromTelegram({ id: recipientUid, firstName: 'RecipientPG' });
      const reg = await chApp.channels.registerChannel(raceUid, chChatId);
      const issued = await chApp.channels.issueTransferToken(raceUid, reg.channel.id);
      const tokenRace = await Promise.allSettled(
        Array.from({ length: 5 }, () =>
          chApp.channels.redeemOwnershipToken(recipientUid, issued.rawToken),
        ),
      );
      expect(tokenRace.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(tokenRace.filter((r) => r.status === 'rejected')).toHaveLength(4);
      expect(
        (await chApp.channels.getChannelForActor(recipientUid, reg.channel.id)).ownerUserId,
      ).toBe(recipientUid);

      // Phase 4: encrypted source credentials, 10-way concurrent ON CONFLICT dedup race, and due-source JOIN on PostgreSQL 16
      const { SecretBox } = await import('@opengenerate/core');
      const pgSecretBox = SecretBox.fromBase64Key(SecretBox.generateKeyBase64());
      const srcApp = createApp({
        db,
        api: {
          async call() {
            return true as never;
          },
        },
        fetch: async (url) => ({
          status: 200,
          ok: true,
          url,
          headers: { get: () => '"pg-etag"' },
          text: async () =>
            `<rss version="2.0"><channel><item><guid>pg-1</guid><title>Postgres Story</title><link>https://pg.example.com/1</link><description>Body text on PG16.</description></item></channel></rss>`,
          json: async () => ({}) as never,
        }),
        clock,
        logger: createConsoleLogger('error'),
        secretBox: pgSecretBox,
        superAdminIds: [1001],
      });

      const pgSrc = await srcApp.sources.createSource(recipientUid, reg.channel.id, {
        name: 'PG RSS',
        kind: 'rss',
        url: 'https://pg.example.com/feed.xml',
        credentials: { authType: 'bearer', token: 'pg-secret-token' },
      });
      expect(pgSrc.hasCredentials).toBe(true);

      // 10-way concurrent ON CONFLICT (channel_id, dedupe_hash) DO NOTHING race on real Postgres 16
      const raceHash = `pg_race_${Date.now()}`;
      const dedupeRace = await Promise.all(
        Array.from({ length: 10 }, () =>
          srcApp.contentItems.insertIfNew({
            channelId: reg.channel.id,
            sourceId: pgSrc.id,
            externalId: 'race-ext',
            canonicalUrl: `https://pg.example.com/${raceHash}`,
            dedupeHash: raceHash,
            contentHash: null,
            title: 'Race Item',
            bodyText: 'Concurrent insert test',
            summary: null,
            author: null,
            publishedAt: null,
            media: [],
            tags: [],
          }),
        ),
      );
      expect(dedupeRace.filter((r) => r.inserted)).toHaveLength(1);
      expect(dedupeRace.filter((r) => !r.inserted)).toHaveLength(9);

      // Verify due-source JOIN scheduling & polling on Postgres 16
      const dueQueued = await srcApp.scheduleDueSources();
      expect(dueQueued).toBeGreaterThanOrEqual(1);
      const pollRes = await srcApp.sources.pollSourceManual(recipientUid, pgSrc.id);
      expect(pollRes.status).toBe('ok');
      expect(pollRes.insertedCount).toBe(1);

      // Phase 5: custom-base-URL AI provider (optional model) + remote catalog search + completion + health report on Postgres 16
      const aiApp = createApp({
        db,
        api: {
          async call() {
            return true as never;
          },
        },
        fetch: async (url) => {
          if (url === 'https://pg-ai.example.com/v1/models') {
            return {
              status: 200,
              ok: true,
              url,
              headers: { get: () => 'application/json' },
              text: async () =>
                JSON.stringify({
                  data: [
                    { id: 'gpt-4o-mini', name: 'GPT-4o Mini', context_length: 128000 },
                    { id: 'deepseek-chat:free', name: 'DeepSeek Free', context_length: 64000 },
                  ],
                }),
              json: async () => ({}) as never,
            };
          }
          return {
            status: 200,
            ok: true,
            url,
            headers: { get: () => 'application/json' },
            text: async () =>
              JSON.stringify({
                choices: [{ message: { content: 'PG16 AI OK' }, finish_reason: 'stop' }],
                usage: { prompt_tokens: 15, completion_tokens: 5 },
              }),
            json: async () => ({}) as never,
          };
        },
        clock,
        logger: createConsoleLogger('error'),
        secretBox: pgSecretBox,
        superAdminIds: [1001],
      });

      const pgProv = await aiApp.ai.createProvider(1001, {
        scope: 'public',
        name: 'PG Custom Gateway',
        adapter: 'openai_compat',
        baseUrl: 'https://pg-ai.example.com/v1/',
        apiKey: 'pg-ai-key',
      });
      const browse = await aiApp.ai.browseProviderModels(1001, pgProv.id, { query: 'deepseek' });
      expect(browse.page.total).toBe(1);
      await aiApp.ai.toggleCatalogModel(1001, pgProv.id, browse.page.items[0]!.catalogIndex);
      const exec = await aiApp.ai.complete({
        operation: 'process',
        messages: [{ role: 'user', content: 'Test on Postgres 16' }],
      });
      expect(exec.text).toBe('PG16 AI OK');
      const health = await aiApp.ai.getHealthReport(1001);
      expect(health.usage24h.okRequests).toBeGreaterThanOrEqual(1);

      // Phase 6: 10-way concurrent atomic claimForPublish race & publishing on PostgreSQL 16
      const pgItem = (await srcApp.sources.listChannelItems(recipientUid, reg.channel.id))
        .items[0]!;
      const createdPost = await aiApp.posts.createIfAbsent({
        channelId: reg.channel.id,
        contentItemId: pgItem.id,
        status: 'scheduled',
        title: 'PG16 Race Post',
        bodyHtml: 'Atomic publish claim test on Postgres 16.',
        summary: 'Summary',
        category: 'Tech',
        hashtags: ['#PG16'],
        relevanceScore: 95,
        isAd: false,
        adReason: null,
        mediaType: null,
        mediaUrl: null,
        sourceUrl: pgItem.canonicalUrl,
        renderedHtml: '<b>PG16 Race Post</b>\n\nAtomic publish claim test on Postgres 16.',
        scheduledFor: clock.now(),
        aiProviderId: pgProv.id,
        aiModelId: 'deepseek-chat:free',
      });
      expect(createdPost.created).toBe(true);

      const pubClaimRace = await Promise.all(
        Array.from({ length: 10 }, () => aiApp.posts.claimForPublish(createdPost.post.id)),
      );
      expect(pubClaimRace.filter((r) => r !== null)).toHaveLength(1);
      expect(pubClaimRace.filter((r) => r === null)).toHaveLength(9);

      await aiApp.posts.markPublished(createdPost.post.id, 77701);
      const foundByTg = await aiApp.posts.getByChannelAndTelegramMessageId(reg.channel.id, 77701);
      expect(foundByTg?.id).toBe(createdPost.post.id);

      // Phase 7: Discussion-Group Q&A atomic deduplication, 10-way claimForProcessing race & multi-turn lookup
      const qaIns1 = await aiApp.qaInteractions.createPendingIfAbsent({
        channelId: reg.channel.id,
        discussionChatId: -100888999,
        threadRootMsgId: 4001,
        channelMessageId: 77701,
        postId: createdPost.post.id,
        askerUserId: 9001,
        askerName: '@pg_reader',
        questionMessageId: 4002,
        questionText: 'How does PostgreSQL 16 locking work here?',
        fallbackPostText: null,
      });
      expect(qaIns1.created).toBe(true);

      const qaInsDup = await aiApp.qaInteractions.createPendingIfAbsent({
        channelId: reg.channel.id,
        discussionChatId: -100888999,
        threadRootMsgId: 4001,
        channelMessageId: 77701,
        postId: createdPost.post.id,
        askerUserId: 9001,
        askerName: '@pg_reader',
        questionMessageId: 4002,
        questionText: 'Duplicate update',
        fallbackPostText: null,
      });
      expect(qaInsDup.created).toBe(false);
      expect(qaInsDup.interaction.id).toBe(qaIns1.interaction.id);

      const qaClaimRace = await Promise.all(
        Array.from({ length: 10 }, () =>
          aiApp.qaInteractions.claimForProcessing(qaIns1.interaction.id),
        ),
      );
      expect(qaClaimRace.filter((r) => r !== null)).toHaveLength(1);
      expect(qaClaimRace.filter((r) => r === null)).toHaveLength(9);

      await aiApp.qaInteractions.saveGeneratedAnswer(qaIns1.interaction.id, {
        answerHtml: '<b>PG16:</b> Single-statement atomic UPDATE RETURNING prevents races.',
        aiProviderId: pgProv.id,
        aiModelId: 'deepseek-chat:free',
        latencyMs: 120,
      });
      await aiApp.qaInteractions.markAnswered(qaIns1.interaction.id, 4003);

      const byReply = await aiApp.qaInteractions.getByBotReplyMessage(-100888999, 4003);
      expect(byReply?.id).toBe(qaIns1.interaction.id);
      const threadHist = await aiApp.qaInteractions.listRecentAnsweredInThread(
        -100888999,
        4001,
        999999,
        3,
      );
      expect(threadHist).toHaveLength(1);
      expect(threadHist[0]?.answerHtml).toContain('Single-statement atomic');

      // Phase 8: Broadcast atomic launch race, System Health & Platform Stats Report on Postgres 16
      const pgDraft = await aiApp.broadcasts.createDraft(1001, 'all', '<b>PG16 Broadcast</b>');
      const launchRace = await Promise.all(
        Array.from({ length: 5 }, () =>
          aiApp.broadcastRepo.markQueued(pgDraft.id, pgDraft.totalRecipients),
        ),
      );
      expect(launchRace.filter((r) => r !== null)).toHaveLength(1);
      expect(launchRace.filter((r) => r === null)).toHaveLength(4);

      const pgHealth = await aiApp.ops.getSystemHealth(1001);
      expect(pgHealth.channels.active).toBeGreaterThanOrEqual(1);
      expect(pgHealth.jobs.counts.queued).toBeGreaterThanOrEqual(0);

      const pgReport = await aiApp.ops.getPlatformReport(1001);
      expect(pgReport.users.total).toBeGreaterThanOrEqual(2);
      expect(pgReport.automation.postsPublishedAllTime).toBeGreaterThanOrEqual(1);
      expect(pgReport.automation.qaAnswered24h).toBeGreaterThanOrEqual(1);
    } finally {
      await db.close();
    }
  }, 30_000);
});
