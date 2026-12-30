import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Update } from '@grammyjs/types';
import {
  type BotApi,
  type JobKicker,
  type Logger,
  type OpenGenerateApp,
  timingSafeEqual,
} from '@opengenerate/core';

const MAX_WEBHOOK_BYTES = 2 * 1024 * 1024; // 2 MB

export interface ServerOptions {
  host: string;
  port: number;
  webhookPath: string;
  webhookSecret?: string;
  enableWebhook: boolean;
  pingDb: () => Promise<void>;
  app: OpenGenerateApp;
  logger: Logger;
}

export interface RunningHttpServer {
  server: Server;
  port: number;
  close(): Promise<void>;
}

/**
 * Minimal, zero-dependency HTTP server exposing:
 *  - GET /healthz (liveness + DB connectivity check)
 *  - GET /readyz  (readiness)
 *  - POST <webhookPath> (when webhook mode is active, verified by constant-time secret token)
 */
export async function startHttpServer(opts: ServerOptions): Promise<RunningHttpServer> {
  const server = createServer((req, res) => {
    void handleHttpRequest(req, res, opts);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : opts.port;
  opts.logger.info('http.listening', {
    host: opts.host,
    port: actualPort,
    webhook: opts.enableWebhook,
  });

  return {
    server,
    port: actualPort,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

async function handleHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  opts: ServerOptions,
): Promise<void> {
  const path = (req.url ?? '/').split('?')[0];

  if (req.method === 'GET' && (path === '/healthz' || path === '/readyz')) {
    try {
      await opts.pingDb();
      sendJson(res, 200, { ok: true });
    } catch (err) {
      opts.logger.error('healthz.failed', {
        error: err instanceof Error ? err.message : String(err),
      });
      sendJson(res, 503, { ok: false });
    }
    return;
  }

  if (opts.enableWebhook && req.method === 'POST' && path === opts.webhookPath) {
    const header = req.headers['x-telegram-bot-api-secret-token'];
    const token = Array.isArray(header) ? header[0] : header;
    if (!opts.webhookSecret || !token || !timingSafeEqual(token, opts.webhookSecret)) {
      sendJson(res, 401, { ok: false, error: 'unauthorized' });
      return;
    }

    let raw: string;
    try {
      raw = await readBodyLimited(req, MAX_WEBHOOK_BYTES);
    } catch (err) {
      const code = err instanceof BodyTooLargeError ? 413 : 400;
      sendJson(res, code, { ok: false });
      return;
    }

    let update: Update;
    try {
      update = JSON.parse(raw) as Update;
    } catch {
      sendJson(res, 400, { ok: false, error: 'invalid_json' });
      return;
    }

    try {
      await opts.app.handleUpdate(update);
      sendJson(res, 200, { ok: true });
    } catch (err) {
      opts.logger.error('webhook.update_failed', {
        updateId: update?.update_id,
        error: err instanceof Error ? err.message : String(err),
      });
      // Return 200 or 500? Returning 500 lets Telegram retry transient failures; update_id dedupe prevents duplicates.
      sendJson(res, 500, { ok: false });
    }
    return;
  }

  sendJson(res, 404, { ok: false });
}

class BodyTooLargeError extends Error {}

function readBodyLimited(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.byteLength;
      if (total > limit) {
        req.destroy();
        reject(new BodyTooLargeError('Request body too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
  });
  res.end(payload);
}

/** Long-polling loop for development and NAT/firewalled self-hosted deployments. */
export class PollingLoop {
  private running = false;
  private offset = 0;
  private loopPromise: Promise<void> | null = null;

  constructor(
    private readonly api: BotApi,
    private readonly app: OpenGenerateApp,
    private readonly logger: Logger,
    private readonly timeoutSeconds = 25,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.loopPromise = this.run();
  }

  async stop(): Promise<void> {
    this.running = false;
    await this.loopPromise;
  }

  private async run(): Promise<void> {
    // Ensure any previous webhook is cleared before polling.
    try {
      await this.api.call('deleteWebhook', { drop_pending_updates: false });
    } catch (err) {
      this.logger.warn('polling.delete_webhook_failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    let backoffMs = 1000;
    while (this.running) {
      try {
        const updates = await this.api.call('getUpdates', {
          offset: this.offset || undefined,
          timeout: this.timeoutSeconds,
          allowed_updates: [
            'message',
            'callback_query',
            'pre_checkout_query',
            'my_chat_member',
            'chat_member',
          ],
        });
        backoffMs = 1000;
        for (const u of updates) {
          this.offset = Math.max(this.offset, u.update_id + 1);
          try {
            await this.app.handleUpdate(u);
          } catch (err) {
            this.logger.error('polling.update_failed', {
              updateId: u.update_id,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }
      } catch (err) {
        if (!this.running) break;
        this.logger.warn('polling.fetch_failed', {
          backoffMs,
          error: err instanceof Error ? err.message : String(err),
        });
        await sleep(backoffMs);
        backoffMs = Math.min(30_000, backoffMs * 2);
      }
    }
  }
}

/** Background worker loop that also implements JobKicker for immediate wake-ups. */
export class WorkerLoop implements JobKicker {
  private running = false;
  private timer: NodeJS.Timeout | null = null;
  private wakeResolve: (() => void) | null = null;
  private loopPromise: Promise<void> | null = null;
  private app: OpenGenerateApp | null = null;

  constructor(
    private readonly pollMs: number,
    private readonly logger: Logger,
  ) {}

  attach(app: OpenGenerateApp): void {
    this.app = app;
  }

  async kick(delaySeconds = 0): Promise<void> {
    if (delaySeconds <= 0 && this.wakeResolve) {
      const fn = this.wakeResolve;
      this.wakeResolve = null;
      fn();
    }
  }

  start(): void {
    if (this.running) return;
    if (!this.app) throw new Error('WorkerLoop.attach(app) must be called before start()');
    this.running = true;
    this.loopPromise = this.run(this.app);
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    if (this.wakeResolve) {
      const fn = this.wakeResolve;
      this.wakeResolve = null;
      fn();
    }
    await this.loopPromise;
  }

  private async run(app: OpenGenerateApp): Promise<void> {
    let lastMaint = 0;
    let lastSourcePoll = 0;
    while (this.running) {
      try {
        const now = Math.floor(Date.now() / 1000);
        if (now - lastMaint >= 3600) {
          await app.scheduleMaintenance();
          lastMaint = now;
        }
        if (now - lastSourcePoll >= 60) {
          await app.scheduleDueSources();
          await app.schedulePipeline();
          lastSourcePoll = now;
        }
        const res = await app.tickJobs({ batchSize: 10, leaseSeconds: 120 });
        if (res.claimed > 0) {
          // More work may be queued; drain immediately before sleeping.
          continue;
        }
      } catch (err) {
        this.logger.error('worker.tick_failed', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
      await this.waitInterval();
    }
  }

  private waitInterval(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.running) return resolve();
      this.wakeResolve = () => {
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        resolve();
      };
      this.timer = setTimeout(() => {
        this.wakeResolve = null;
        this.timer = null;
        resolve();
      }, this.pollMs);
    });
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
