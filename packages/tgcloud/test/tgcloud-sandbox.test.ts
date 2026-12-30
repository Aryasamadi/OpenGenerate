import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import vm from 'node:vm';
import { migrate } from '@opengenerate/core';
import { describe, expect, it } from 'vitest';
import { SqliteDriver } from '../../node/src/drivers/sqlite.js';
import { buildTgCloudTarget, validateTgCloudBundle } from '../src/build.js';

/**
 * Portability guard:
 * Builds the REAL Telegram Serverless bundle and executes it inside a stripped V8
 * context that exposes ONLY the globals available in Telegram Serverless
 * (no setTimeout, no URL, no Buffer, no process, no global fetch, no AbortController).
 */
describe('Telegram Serverless build & stripped-isolate portability guard', () => {
  it('builds a valid tgcloud bundle and executes handlers + tasks inside a stripped V8 sandbox', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'tgcloud-guard-'));
    try {
      // Real 256-bit standard base64 key containing '+' and '/' (like `openssl rand -base64 32`)
      const keyBytes = new Uint8Array(32);
      for (let i = 0; i < 32; i++) keyBytes[i] = 250 - i;
      const testEncryptionKey = Buffer.from(keyBytes).toString('base64');

      const built = await buildTgCloudTarget(outDir, {
        SUPER_ADMIN_IDS: '99',
        LOG_LEVEL: 'error',
        ENCRYPTION_KEY: testEncryptionKey,
      });
      expect(built.hasEncryptionKey).toBe(true);

      for (const rel of built.files) {
        expect(existsSync(join(outDir, rel))).toBe(true);
      }

      const adapterSrc = readFileSync(join(outDir, 'tgcloud/lib/adapter.js'), 'utf8');
      expect(() => validateTgCloudBundle(adapterSrc)).not.toThrow();

      // Prepare an in-memory SQLite database migrated with the exact same schema.
      const memDriver = new SqliteDriver(':memory:');
      await migrate(memDriver, 1_700_000_000);
      // Use a second handle? SqliteDriver owns DatabaseSync — let's build mock sdk.db over a DatabaseSync.
      await memDriver.close();

      const rawDb = new DatabaseSync(':memory:');
      // Apply the SQLite DDL via a thin SqliteDriver? Simpler: reuse SqliteDriver-like helper
      const { migrationSql, migrations } = await import('@opengenerate/core');
      for (const m of migrations) {
        for (const s of migrationSql(m, 'sqlite')) rawDb.exec(s);
      }

      const apiCalls: Array<{ method: string; params: Record<string, unknown> | undefined }> = [];
      const enqueuedTasks: Array<{ name: string; input: unknown; opts: unknown }> = [];
      const kvStore = new Map<string, unknown>();
      let nextMsgId = 500;

      const mockSdk = {
        db: {
          async all(sql: string, params?: Record<string, unknown>) {
            const stmt = rawDb.prepare(sql);
            return (params ? stmt.all(params as Record<string, string>) : stmt.all()).map((r) => ({
              ...r,
            }));
          },
          async get(sql: string, params?: Record<string, unknown>) {
            const stmt = rawDb.prepare(sql);
            const row = params ? stmt.get(params as Record<string, string>) : stmt.get();
            return row ? { ...row } : null;
          },
          async run(sql: string, params?: Record<string, unknown>) {
            const stmt = rawDb.prepare(sql);
            if (/\bRETURNING\b/i.test(sql)) {
              const rows = (params ? stmt.all(params as Record<string, string>) : stmt.all()).map(
                (r) => ({ ...r }),
              );
              return { rowsAffected: rows.length, lastInsertRowid: 0, rows };
            }
            const info = params ? stmt.run(params as Record<string, string>) : stmt.run();
            return {
              rowsAffected: Number(info.changes),
              lastInsertRowid: Number(info.lastInsertRowid),
              rows: [],
            };
          },
        },
        api: new Proxy(
          {},
          {
            get(_target, prop: string) {
              return async (params?: Record<string, unknown>) => {
                apiCalls.push({ method: prop, params });
                if (prop === 'sendMessage') return { message_id: nextMsgId++ };
                if (prop === 'getMe') {
                  return { id: 999, is_bot: true, first_name: 'OG', username: 'og_isolate_bot' };
                }
                if (prop === 'getChat') {
                  if (Number(params?.chat_id) === -100777888) {
                    return { id: -100777888, type: 'supergroup', title: 'Isolate Comments' };
                  }
                  return {
                    id: Number(params?.chat_id ?? -100555666),
                    type: 'channel',
                    title: 'Isolate Channel',
                    linked_chat_id: -100777888,
                  };
                }
                if (prop === 'getChatMember') {
                  if (Number(params?.user_id) === 999) {
                    return { status: 'administrator', can_post_messages: true };
                  }
                  return { status: 'creator' };
                }
                return true;
              };
            },
          },
        ),
        BotApiError: class BotApiError extends Error {
          code = 400;
          description = '';
          method = '';
          parameters = {};
        },
        InputFile: class InputFile {
          constructor(
            public bytes: Uint8Array,
            public filename: string,
          ) {}
        },
        fetch: async (url: string, init?: { headers?: Record<string, string> }) => {
          if (url === 'https://serverless.example.com/feed.xml') {
            if (init?.headers?.Authorization !== 'Basic dXNlcjpwYXNz') {
              throw new Error(
                `Expected Basic Auth header, got: ${String(init?.headers?.Authorization)}`,
              );
            }
            const xml = `<?xml version="1.0"?><rss version="2.0"><channel><item><guid>sv-1</guid><title>Isolate RSS Item</title><link>https://serverless.example.com/post-1?utm_source=x</link><description>&lt;p&gt;Parsed cleanly with zero URL/Buffer/DOM globals!&lt;/p&gt;</description></item></channel></rss>`;
            return {
              status: 200,
              ok: true,
              url,
              headers: { get: () => null },
              text: async () => xml,
              json: async () => ({}),
            };
          }
          if (url === 'https://serverless-gem.example.com/v1beta/models?pageSize=200') {
            return {
              status: 200,
              ok: true,
              url,
              headers: { get: () => 'application/json' },
              text: async () =>
                JSON.stringify({
                  models: [
                    {
                      name: 'models/gemini-2.5-flash',
                      displayName: 'Gemini 2.5 Flash',
                      inputTokenLimit: 1000000,
                      supportedGenerationMethods: ['generateContent'],
                    },
                  ],
                }),
              json: async () => ({}),
            };
          }
          if (
            url ===
            'https://serverless-gem.example.com/v1beta/models/gemini-2.5-flash:generateContent'
          ) {
            const rawBody =
              init && 'body' in init && typeof (init as { body?: unknown }).body === 'string'
                ? (init as { body: string }).body
                : '';
            const isQaCall = rawBody.includes('<user_question>');
            const replyText = isQaCall
              ? '<b>Isolate Q&amp;A Answer:</b> Parsed and answered completely inside stripped V8 isolate!'
              : JSON.stringify({
                  title: 'Isolate Published Headline',
                  body: 'Processed and published completely inside stripped V8 isolate.',
                  summary: 'Isolate E2E summary.',
                  category: 'Serverless',
                  hashtags: ['OpenGenerate'],
                  relevance_score: 95,
                  is_ad: false,
                  ad_reason: null,
                });
            return {
              status: 200,
              ok: true,
              url,
              headers: { get: () => 'application/json' },
              text: async () =>
                JSON.stringify({
                  candidates: [
                    {
                      content: {
                        parts: [{ text: replyText }],
                      },
                      finishReason: 'STOP',
                    },
                  ],
                  usageMetadata: { promptTokenCount: 15, candidatesTokenCount: 12 },
                }),
              json: async () => ({}),
            };
          }
          throw new Error(`unexpected fetch url: ${url}`);
        },
        kv: {
          async get(k: string) {
            return kvStore.get(k);
          },
          async set(k: string, v: unknown) {
            kvStore.set(k, v);
          },
          async delete(k: string) {
            kvStore.delete(k);
          },
        },
        tasks: {
          async enqueue(name: string, input?: unknown, opts?: unknown) {
            enqueuedTasks.push({ name, input, opts });
          },
        },
      };

      // Evaluate bundled adapter inside a stripped V8 sandbox (NO Node/DOM globals!).
      // Strip the single `import { ... } from "sdk";` line and inject `sdk` as a parameter.
      const transformed = adapterSrc
        .replace(/import\s*\{([^}]+)\}\s*from\s*["']sdk["'];?/g, (_, names: string) => {
          const bindings = names.replace(/\bas\b/g, ':');
          return `const {${bindings}} = __sdk;`;
        })
        .replace(
          /export\s*\{([^}]+)\};?\s*$/,
          (_, names: string) => `return {${names.replace(/([\w$]+)\s+as\s+([\w$]+)/g, '$2:$1')}};`,
        );

      const sandbox = vm.createContext({
        console,
        TextEncoder,
        TextDecoder,
        crypto,
        Intl,
        __sdk: mockSdk,
        // Explicitly verify absent globals are undefined:
        setTimeout: undefined,
        setInterval: undefined,
        URL: undefined,
        Buffer: undefined,
        process: undefined,
        fetch: undefined,
        AbortController: undefined,
        atob: undefined,
        btoa: undefined,
      });

      const factory = vm.runInContext(`(function() {\n${transformed}\n})`, sandbox) as () => {
        createTgCloudApp: (cfg: {
          superAdminIds: number[];
          logLevel: 'error';
          encryptionKey?: string;
        }) => {
          handleUpdate: (u: unknown) => Promise<{ deduplicated: boolean }>;
          tickJobs: (opts?: unknown) => Promise<{ completed: number }>;
          scheduleDueSources: () => Promise<number>;
          schedulePipeline: () => Promise<{ processJobs: number; publishJobs: number }>;
          plans: {
            listPublicPlans: () => Promise<Array<{ id: number; slug: string }>>;
            activatePlanForUser: (uid: number, planId: number) => Promise<unknown>;
          };
          channels: {
            registerChannel: (uid: number, chatId: number) => Promise<{ channel: { id: number } }>;
            updatePublishingSettings: (
              uid: number,
              cid: number,
              patch: unknown,
            ) => Promise<unknown>;
            updateContentConfig: (uid: number, cid: number, patch: unknown) => Promise<unknown>;
          };
          sources: {
            createSource: (uid: number, cid: number, input: unknown) => Promise<{ id: number }>;
            listChannelItems: (
              uid: number,
              cid: number,
            ) => Promise<{ total: number; items: Array<{ title: string }> }>;
          };
          ai: {
            createProvider: (uid: number, input: unknown) => Promise<{ id: number }>;
            browseProviderModels: (
              uid: number,
              pid: number,
              opts?: unknown,
            ) => Promise<{ page: { items: Array<{ id: string; catalogIndex: number }> } }>;
            toggleCatalogModel: (uid: number, pid: number, idx: number) => Promise<unknown>;
            complete: (opts: unknown) => Promise<{ text: string }>;
          };
          pipeline: {
            listChannelPosts: (
              uid: number,
              cid: number,
              filter: string,
            ) => Promise<{
              page: {
                total: number;
                items: Array<{ status: string; title: string; telegramMessageId: number | null }>;
              };
            }>;
          };
          qa: {
            listChannelQaHistory: (
              uid: number,
              cid: number,
            ) => Promise<{ page: { total: number; items: Array<{ status: string }> } }>;
          };
          broadcasts: {
            createDraft: (
              uid: number,
              aud: string,
              html: string,
            ) => Promise<{ id: number; status: string }>;
            launchBroadcast: (uid: number, id: number) => Promise<{ id: number; status: string }>;
            getBroadcast: (
              uid: number,
              id: number,
            ) => Promise<{ status: string; sentCount: number }>;
          };
          ops: {
            getSystemHealth: (uid: number) => Promise<{ verdict: string }>;
            getPlatformReport: (
              uid: number,
            ) => Promise<{ users: { total: number }; ops: { broadcastsCompleted: number } }>;
          };
        };
      };

      const runtimeSrc = readFileSync(join(outDir, 'tgcloud/lib/runtime.js'), 'utf8');
      expect(runtimeSrc).toContain(testEncryptionKey);
      const { createTgCloudApp } = factory();
      const app = createTgCloudApp({
        superAdminIds: [99],
        logLevel: 'error',
        encryptionKey: testEncryptionKey,
      });

      // 1. Admin sends /start -> onboarding panel sent (msg 500)
      await app.handleUpdate({
        update_id: 1,
        message: {
          message_id: 1,
          date: 1_700_000_000,
          chat: { id: 99, type: 'private', first_name: 'Boss' },
          from: { id: 99, is_bot: false, first_name: 'Boss' },
          text: '/start',
        },
      });
      // 2. Picks English -> edits msg 500
      await app.handleUpdate({
        update_id: 2,
        callback_query: {
          id: 'cb1',
          from: { id: 99, is_bot: false, first_name: 'Boss' },
          chat_instance: 'ci',
          data: 'lang:en',
          message: { message_id: 500, date: 1_700_000_000, chat: { id: 99, type: 'private' } },
        },
      });
      // 3. Enqueues test ping job -> kicks tgcloud tasks.enqueue('pump')
      await app.handleUpdate({
        update_id: 3,
        callback_query: {
          id: 'cb2',
          from: { id: 99, is_bot: false, first_name: 'Boss' },
          chat_instance: 'ci',
          data: 'admin:ping',
          message: { message_id: 500, date: 1_700_000_000, chat: { id: 99, type: 'private' } },
        },
      });

      // 4. Toggle global automation & open support ticket inside the stripped V8 isolate
      await app.handleUpdate({
        update_id: 4,
        callback_query: {
          id: 'cb3',
          from: { id: 99, is_bot: false, first_name: 'Boss' },
          chat_instance: 'ci',
          data: 'adm:auto',
          message: { message_id: 500, date: 1_700_000_000, chat: { id: 99, type: 'private' } },
        },
      });
      await app.handleUpdate({
        update_id: 5,
        callback_query: {
          id: 'cb4',
          from: { id: 99, is_bot: false, first_name: 'Boss' },
          chat_instance: 'ci',
          data: 'sup:n',
          message: { message_id: 500, date: 1_700_000_000, chat: { id: 99, type: 'private' } },
        },
      });
      await app.handleUpdate({
        update_id: 6,
        message: {
          message_id: 2,
          date: 1_700_000_001,
          chat: { id: 99, type: 'private', first_name: 'Boss' },
          from: { id: 99, is_bot: false, first_name: 'Boss' },
          text: 'Serverless smoke test',
        },
      });
      await app.handleUpdate({
        update_id: 7,
        message: {
          message_id: 3,
          date: 1_700_000_002,
          chat: { id: 99, type: 'private', first_name: 'Boss' },
          from: { id: 99, is_bot: false, first_name: 'Boss' },
          text: 'Ticket body works inside V8 sandbox without Node globals.',
        },
      });

      expect(apiCalls.filter((c) => c.method === 'editMessageText').length).toBeGreaterThanOrEqual(
        4,
      );
      expect(enqueuedTasks).toHaveLength(1);
      expect(enqueuedTasks[0]?.name).toBe('pump');

      // 5. Phase 2: /paysupport, Subscription Hub, and Stars wallet top-up + pre_checkout_query inside stripped isolate
      await app.handleUpdate({
        update_id: 8,
        message: {
          message_id: 4,
          date: 1_700_000_003,
          chat: { id: 99, type: 'private', first_name: 'Boss' },
          from: { id: 99, is_bot: false, first_name: 'Boss' },
          text: '/paysupport',
        },
      });
      await app.handleUpdate({
        update_id: 9,
        callback_query: {
          id: 'cb5',
          from: { id: 99, is_bot: false, first_name: 'Boss' },
          chat_instance: 'ci',
          data: 'bil:top:100',
          message: { message_id: 500, date: 1_700_000_003, chat: { id: 99, type: 'private' } },
        },
      });
      const inv = apiCalls.find((c) => c.method === 'sendInvoice');
      expect(inv?.params?.currency).toBe('XTR');
      await app.handleUpdate({
        update_id: 10,
        pre_checkout_query: {
          id: 'pq_tgcloud_1',
          from: { id: 99, is_bot: false, first_name: 'Boss' },
          currency: 'XTR',
          total_amount: 100,
          invoice_payload: String(inv?.params?.payload),
        },
      });
      expect(
        apiCalls.some((c) => c.method === 'answerPreCheckoutQuery' && c.params?.ok === true),
      ).toBe(true);

      // 6. Phase 3: My Channels & my_chat_member inside the stripped V8 isolate (no Node/DOM globals)
      await app.handleUpdate({
        update_id: 11,
        callback_query: {
          id: 'cb6',
          from: { id: 99, is_bot: false, first_name: 'Boss' },
          chat_instance: 'ci',
          data: 'channels',
          message: { message_id: 500, date: 1_700_000_004, chat: { id: 99, type: 'private' } },
        },
      });
      await app.handleUpdate({
        update_id: 12,
        my_chat_member: {
          chat: { id: -100999, type: 'channel', title: 'Unregistered' },
          from: { id: 99, is_bot: false, first_name: 'Boss' },
          date: 1_700_000_005,
          old_chat_member: { status: 'left', user: { id: 999, is_bot: true, first_name: 'OG' } },
          new_chat_member: {
            status: 'administrator',
            user: { id: 999, is_bot: true, first_name: 'OG' },
          },
        },
      });

      // 7. Phase 4 + 5 + 6: Full automated pipeline inside the stripped V8 isolate!
      //    (URL, Buffer, btoa, fetch, AbortController are ALL undefined!)
      // Re-enable global automation (step 4 toggled it off)
      await app.handleUpdate({
        update_id: 13,
        callback_query: {
          id: 'cb7',
          from: { id: 99, is_bot: false, first_name: 'Boss' },
          chat_instance: 'ci',
          data: 'adm:auto',
          message: { message_id: 500, date: 1_700_000_006, chat: { id: 99, type: 'private' } },
        },
      });

      // Configure Custom-Base-URL Gemini provider (optional model) + remote search + enable model
      const svProv = await app.ai.createProvider(99, {
        scope: 'public',
        name: 'Serverless Gemini Mirror',
        adapter: 'gemini',
        baseUrl: 'https://serverless-gem.example.com/v1beta',
        apiKey: 'sv-gem-key',
      });
      const storedKeyRow = rawDb
        .prepare('SELECT api_key_enc FROM ai_providers WHERE id = ?')
        .get(svProv.id) as { api_key_enc: string } | undefined;
      expect(storedKeyRow?.api_key_enc).toMatch(/^v1:[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
      expect(storedKeyRow?.api_key_enc).not.toContain('sv-gem-key');
      const svCatalog = await app.ai.browseProviderModels(99, svProv.id, { query: 'flash' });
      expect(svCatalog.page.items[0]?.id).toBe('gemini-2.5-flash');
      await app.ai.toggleCatalogModel(99, svProv.id, svCatalog.page.items[0]!.catalogIndex);

      // Register auto-publish channel & RSS source with encrypted Basic Auth
      const regCh = await app.channels.registerChannel(99, -100555666);
      await app.channels.updatePublishingSettings(99, regCh.channel.id, {
        publishMode: 'auto',
        timezone: 'UTC',
      });
      await app.sources.createSource(99, regCh.channel.id, {
        name: 'Serverless RSS',
        kind: 'rss',
        url: 'https://serverless.example.com/feed.xml',
        credentials: { authType: 'basic', username: 'user', password: 'pass' },
      });
      expect(await app.scheduleDueSources()).toBe(1);

      // 8. Pump executes system.ping -> source.poll -> item.process -> post.publish end-to-end!
      let totalCompleted = 0;
      for (let i = 0; i < 5; i++) {
        await app.schedulePipeline();
        const t = await app.tickJobs({ batchSize: 10, leaseSeconds: 90 });
        totalCompleted += t.completed;
        if (t.completed === 0) break;
      }
      expect(totalCompleted).toBeGreaterThanOrEqual(4);

      const discovered = await app.sources.listChannelItems(99, regCh.channel.id);
      expect(discovered.total).toBe(1);
      expect(discovered.items[0]?.title).toBe('Isolate RSS Item');

      const published = await app.pipeline.listChannelPosts(99, regCh.channel.id, 'published');
      expect(published.page.total).toBe(1);
      expect(published.page.items[0]?.title).toBe('Isolate Published Headline');
      const publishedTgMsgId = published.page.items[0]!.telegramMessageId!;
      expect(publishedTgMsgId).toBeGreaterThan(0);
      expect(
        apiCalls.some(
          (c) => c.method === 'sendMessage' && Number(c.params?.chat_id) === -100555666,
        ),
      ).toBe(true);

      // 9. Phase 7: Linked Discussion-Group AI Q&A inside the stripped V8 isolate!
      const proPlan = (await app.plans.listPublicPlans()).find((p) => p.slug === 'pro')!;
      await app.plans.activatePlanForUser(99, proPlan.id);
      await app.channels.updateContentConfig(99, regCh.channel.id, { qaEnabled: true });

      await app.handleUpdate({
        update_id: 14,
        message: {
          message_id: 7002,
          date: 1_700_000_010,
          chat: { id: -100777888, type: 'supergroup', title: 'Isolate Comments' },
          from: { id: 5050, is_bot: false, first_name: 'Reader', username: 'sv_reader' },
          text: 'OpenGenerate How did this run without Node globals?',
          reply_to_message: {
            message_id: 7001,
            date: 1_700_000_009,
            chat: { id: -100777888, type: 'supergroup', title: 'Isolate Comments' },
            is_automatic_forward: true,
            forward_origin: {
              type: 'channel',
              date: 1_700_000_009,
              chat: { id: -100555666, type: 'channel', title: 'Isolate Channel' },
              message_id: publishedTgMsgId,
            },
            text: 'Isolate Published Headline',
          },
        },
      });
      const qaTick = await app.tickJobs({ batchSize: 10, leaseSeconds: 90 });
      expect(qaTick.completed).toBeGreaterThanOrEqual(1);
      expect(
        apiCalls.some(
          (c) =>
            c.method === 'sendMessage' &&
            Number(c.params?.chat_id) === -100777888 &&
            String(c.params?.text ?? '').includes('Isolate Q&amp;A Answer'),
        ),
      ).toBe(true);
      const qaHist = await app.qa.listChannelQaHistory(99, regCh.channel.id);
      expect(qaHist.page.total).toBe(1);
      expect(qaHist.page.items[0]?.status).toBe('answered');

      // 10. Phase 8: Super-Admin Broadcast, System Health & Platform Report inside stripped V8 isolate!
      const svBcast = await app.broadcasts.createDraft(99, 'all', '<b>Isolate Announcement</b>');
      await app.broadcasts.launchBroadcast(99, svBcast.id);
      await app.tickJobs({ batchSize: 10, leaseSeconds: 90 });
      const doneSvBcast = await app.broadcasts.getBroadcast(99, svBcast.id);
      expect(doneSvBcast.status).toBe('completed');
      expect(doneSvBcast.sentCount).toBeGreaterThanOrEqual(1);

      const svHealth = await app.ops.getSystemHealth(99);
      expect(svHealth.verdict).toBe('healthy');
      const svReport = await app.ops.getPlatformReport(99);
      expect(svReport.users.total).toBeGreaterThanOrEqual(1);
      expect(svReport.ops.broadcastsCompleted).toBe(1);

      // Verify schema.js contains all Phase 1–8 tables and zero foreign keys
      const tgSchema = readFileSync(join(outDir, 'tgcloud/schema.js'), 'utf8');
      expect(tgSchema).toContain("export const supportTickets = table('support_tickets'");
      expect(tgSchema).toContain("export const mandatoryChannels = table('mandatory_channels'");
      expect(tgSchema).toContain("export const uiTextOverrides = table('ui_text_overrides'");
      expect(tgSchema).toContain("export const walletLedger = table('wallet_ledger'");
      expect(tgSchema).toContain("export const paymentOrders = table('payment_orders'");
      expect(tgSchema).toContain("export const promoCodes = table('promo_codes'");
      expect(tgSchema).toContain("export const referralRewards = table('referral_rewards'");
      expect(tgSchema).toContain("export const channels = table('channels'");
      expect(tgSchema).toContain("export const channelTokens = table('channel_tokens'");
      expect(tgSchema).toContain("export const sources = table('sources'");
      expect(tgSchema).toContain("export const contentItems = table('content_items'");
      expect(tgSchema).toContain("export const aiProviders = table('ai_providers'");
      expect(tgSchema).toContain("export const aiModels = table('ai_models'");
      expect(tgSchema).toContain("export const aiUsageLogs = table('ai_usage_logs'");
      expect(tgSchema).toContain("export const posts = table('posts'");
      expect(tgSchema).toContain("export const qaInteractions = table('qa_interactions'");
      expect(tgSchema).toContain("export const broadcasts = table('broadcasts'");
      expect(tgSchema).not.toContain('.references(');

      rawDb.close();
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});
