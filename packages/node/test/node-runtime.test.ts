import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, createConsoleLogger, migrate } from '@channel-pilot/core';
import { describe, expect, it } from 'vitest';
import { SqliteDriver } from '../src/drivers/sqlite.js';
import { createNodeFetch } from '../src/http-fetch.js';
import { startHttpServer } from '../src/server.js';
import { HttpBotApi } from '../src/telegram-http.js';

describe('Node runtime adapters', () => {
  it('supports SQLite online backup via VACUUM INTO', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cp-test-'));
    try {
      const src = join(dir, 'main.db');
      const bak = join(dir, 'backup.db');
      const db = new SqliteDriver(src);
      await migrate(db, 1_700_000_000);
      await db.backupTo(bak);
      await db.close();
      expect(existsSync(bak)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('verifies webhook secret token and forwards updates to a fake Telegram API server', async () => {
    const receivedTelegramCalls: Array<{ path: string; body: Record<string, unknown> }> = [];
    const fakeTg = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<
          string,
          unknown
        >;
        receivedTelegramCalls.push({ path: req.url ?? '', body });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result: { message_id: 55 } }));
      });
    });
    await new Promise<void>((r) => fakeTg.listen(0, '127.0.0.1', r));
    const tgPort = (fakeTg.address() as { port: number }).port;

    const db = new SqliteDriver(':memory:');
    await migrate(db, 1_700_000_000);
    const api = new HttpBotApi('123:TESTTOKEN', `http://127.0.0.1:${tgPort}`);
    const logger = createConsoleLogger('error');
    const app = createApp({ db, api, fetch: createNodeFetch(), logger });

    const server = await startHttpServer({
      host: '127.0.0.1',
      port: 0,
      webhookPath: '/webhook',
      webhookSecret: 'super-secret-token-1234',
      enableWebhook: true,
      pingDb: () => db.ping(),
      app,
      logger,
    });

    try {
      const base = `http://127.0.0.1:${server.port}`;

      // Healthz
      const health = await fetch(`${base}/healthz`);
      expect(health.status).toBe(200);

      // Wrong webhook secret -> 401
      const bad = await fetch(`${base}/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'wrong' },
        body: JSON.stringify({ update_id: 1 }),
      });
      expect(bad.status).toBe(401);

      // Valid webhook secret -> 200 and sends onboarding message to fake Telegram API
      const ok = await fetch(`${base}/webhook`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-telegram-bot-api-secret-token': 'super-secret-token-1234',
        },
        body: JSON.stringify({
          update_id: 42,
          message: {
            message_id: 1,
            date: 1_700_000_000,
            chat: { id: 777, type: 'private', first_name: 'Ali' },
            from: { id: 777, is_bot: false, first_name: 'Ali' },
            text: '/start',
          },
        }),
      });
      expect(ok.status).toBe(200);
      expect(receivedTelegramCalls).toHaveLength(1);
      expect(receivedTelegramCalls[0]?.path).toBe('/bot123:TESTTOKEN/sendMessage');
      expect(receivedTelegramCalls[0]?.body.chat_id).toBe(777);
    } finally {
      await server.close();
      await db.close();
      await new Promise<void>((r) => fakeTg.close(() => r()));
    }
  });
});
