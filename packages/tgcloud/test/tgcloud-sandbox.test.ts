import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import vm from 'node:vm';
import { migrate } from '@channel-pilot/core';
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
      const { migrationSql, migrations } = await import('@channel-pilot/core');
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

      expect(apiCalls.filter((c) => c.method === 'sendMessage')).toHaveLength(1);
      expect(apiCalls.filter((c) => c.method === 'editMessageText')).toHaveLength(2);
      expect(enqueuedTasks).toHaveLength(1);
      expect(enqueuedTasks[0]?.name).toBe('pump');

      // 4. Pump runs inside the same stripped isolate and completes the job
      const res = await app.tickJobs({ batchSize: 5, leaseSeconds: 90 });
      expect(res.completed).toBe(1);

      rawDb.close();
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});
