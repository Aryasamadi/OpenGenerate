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
      const built = await buildTgCloudTarget(outDir, {
        SUPER_ADMIN_IDS: '99',
        LOG_LEVEL: 'error',
      });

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
        fetch: async () => {
          throw new Error('fetch not used');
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
        .replace(/export\s*\{([^}]+)\};?\s*$/, 'return {$1};');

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
        createTgCloudApp: (cfg: { superAdminIds: number[]; logLevel: 'error' }) => {
          handleUpdate: (u: unknown) => Promise<{ deduplicated: boolean }>;
          tickJobs: (opts?: unknown) => Promise<{ completed: number }>;
        };
      };

      const { createTgCloudApp } = factory();
      const app = createTgCloudApp({ superAdminIds: [99], logLevel: 'error' });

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

      // 7. Pump runs inside the same stripped isolate and completes the job
      const res = await app.tickJobs({ batchSize: 5, leaseSeconds: 90 });
      expect(res.completed).toBe(1);

      // Verify schema.js contains all Phase 1–3 tables and zero foreign keys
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
      expect(tgSchema).not.toContain('.references(');

      rawDb.close();
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});
