import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, createConsoleLogger, migrate } from '@opengenerate/core';
import { describe, expect, it } from 'vitest';
import { SqliteDriver } from '../src/drivers/sqlite.js';
import { createNodeFetch } from '../src/http-fetch.js';
import { startHttpServer } from '../src/server.js';
import { HttpBotApi } from '../src/telegram-http.js';

describe('Node runtime adapters', () => {
  it('supports SQLite online backup via VACUUM INTO', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'og-test-'));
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

  it('blocks private/loopback SSRF targets, enforces streaming maxBytes cap, and strips auth headers across redirect origins', async () => {
    const seenHeaders: Record<string, string | string[] | undefined>[] = [];
    const targetServer = createServer((req, res) => {
      seenHeaders.push({ ...req.headers });
      if (req.url === '/big') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('A'.repeat(20_000));
        return;
      }
      if (req.url === '/redir') {
        res.writeHead(302, { location: `http://localhost:${targetPort}/final` });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok-final');
    });
    await new Promise<void>((r) => targetServer.listen(0, '127.0.0.1', r));
    const targetPort = (targetServer.address() as { port: number }).port;

    try {
      // Default SSRF-hardened fetch rejects localhost, 127.0.0.1, decimal IP, IPv6 loopback
      const safeFetch = createNodeFetch();
      await expect(safeFetch(`http://127.0.0.1:${targetPort}/final`)).rejects.toThrow();
      await expect(safeFetch(`http://localhost:${targetPort}/final`)).rejects.toThrow();
      await expect(safeFetch(`http://2130706433:${targetPort}/final`)).rejects.toThrow();
      await expect(safeFetch(`http://[::1]:${targetPort}/final`)).rejects.toThrow();

      // Opt-in private fetch still enforces streaming maxBytes AND strips Authorization across redirect origins!
      const localFetch = createNodeFetch({ allowPrivateHosts: true });
      const bigRes = await localFetch(`http://127.0.0.1:${targetPort}/big`, { maxBytes: 4096 });
      await expect(bigRes.text()).rejects.toThrow(/byte limit/i);

      const redirRes = await localFetch(`http://127.0.0.1:${targetPort}/redir`, {
        headers: { Authorization: 'Bearer secret-token', 'X-Safe': 'keep' },
      });
      expect(await redirRes.text()).toBe('ok-final');
      // 1st hop (127.0.0.1) had Authorization; 2nd hop (localhost = different origin) stripped it!
      const lastTwo = seenHeaders.slice(-2);
      expect(lastTwo[0]?.authorization).toBe('Bearer secret-token');
      expect(lastTwo[1]?.authorization).toBeUndefined();
      expect(lastTwo[1]?.['x-safe']).toBe('keep');
    } finally {
      await new Promise<void>((r) => targetServer.close(() => r()));
    }
  });
});
