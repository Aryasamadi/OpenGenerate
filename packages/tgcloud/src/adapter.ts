import {
  type BotApi,
  type BotMethod,
  type BotParams,
  type BotResult,
  createApp,
  createConsoleLogger,
  type HttpFetch,
  type HttpRequestInit,
  type HttpResponseLike,
  type JobKicker,
  type KvStore,
  type LogLevel,
  type OpenGenerateApp,
  rewritePlaceholders,
  SecretBox,
  type SqlDriver,
  type SqlRunResult,
  type SqlValue,
  TelegramApiError,
  type UploadFile,
} from '@opengenerate/core';
import { api, BotApiError, db, InputFile, kv, fetch as sdkFetch, tasks } from 'sdk';

export interface TgCloudDeployConfig {
  superAdminIds: number[];
  logLevel: LogLevel;
  encryptionKey?: string;
}

function toNamedParams(params?: readonly SqlValue[]): Record<string, unknown> | undefined {
  if (!params || params.length === 0) return undefined;
  const out: Record<string, unknown> = {};
  for (let i = 0; i < params.length; i++) {
    out[`:p${i + 1}`] = params[i] ?? null;
  }
  return out;
}

const tgcloudDb: SqlDriver = {
  dialect: 'sqlite',
  async all<T = Record<string, unknown>>(sql: string, params?: readonly SqlValue[]): Promise<T[]> {
    const { sql: rewritten } = rewritePlaceholders(sql, 'named');
    return (await db.all(rewritten, toNamedParams(params))) as T[];
  },
  async get<T = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlValue[],
  ): Promise<T | null> {
    const { sql: rewritten } = rewritePlaceholders(sql, 'named');
    return (await db.get(rewritten, toNamedParams(params))) as T | null;
  },
  async run(sql: string, params?: readonly SqlValue[]): Promise<SqlRunResult> {
    const { sql: rewritten } = rewritePlaceholders(sql, 'named');
    const res = await db.run(rewritten, toNamedParams(params));
    return { rowsAffected: res.rowsAffected, rows: res.rows ?? [] };
  },
};

function convertUploads(value: unknown): unknown {
  if (
    typeof value === 'object' &&
    value !== null &&
    (value as { kind?: unknown }).kind === 'upload' &&
    (value as { bytes?: unknown }).bytes instanceof Uint8Array
  ) {
    const u = value as UploadFile;
    return new InputFile(u.bytes, u.filename, u.mimeType ? { type: u.mimeType } : undefined);
  }
  if (Array.isArray(value)) return value.map(convertUploads);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = convertUploads(v);
    }
    return out;
  }
  return value;
}

const tgcloudApi: BotApi = {
  async call<M extends BotMethod>(method: M, params?: BotParams<M>): Promise<BotResult<M>> {
    const fn = api[String(method)];
    if (!fn) throw new Error(`Bot API method not available on sdk.api: ${String(method)}`);
    try {
      const converted = params ? (convertUploads(params) as Record<string, unknown>) : undefined;
      return (await fn(converted)) as BotResult<M>;
    } catch (err) {
      if (err instanceof BotApiError) {
        throw new TelegramApiError(
          err.method || String(method),
          err.code,
          err.description,
          err.parameters ?? {},
        );
      }
      throw err;
    }
  },
};

const tgcloudKv: KvStore = {
  async get<T = unknown>(key: string): Promise<T | null> {
    const val = await kv.get(key);
    return val === undefined ? null : (val as T);
  },
  async set(key: string, value: unknown, ttlSeconds?: number): Promise<void> {
    await kv.set(
      key,
      value,
      ttlSeconds === undefined
        ? undefined
        : { ttl: Math.min(2_592_000, Math.max(1, Math.floor(ttlSeconds))) },
    );
  },
  async delete(key: string): Promise<void> {
    await kv.delete(key);
  },
};

const tgcloudFetch: HttpFetch = async (
  url: string,
  init?: HttpRequestInit,
): Promise<HttpResponseLike> => {
  const res = await sdkFetch(url, {
    method: init?.method,
    headers: init?.headers,
    body: init?.body,
  });
  return {
    status: res.status,
    ok: res.ok,
    url: res.url,
    headers: { get: (name: string) => res.headers.get(name) },
    text: () => res.text(),
    json: <T = unknown>() => res.json() as Promise<T>,
    bytes:
      typeof res.arrayBuffer === 'function'
        ? async () => new Uint8Array(await res.arrayBuffer!())
        : undefined,
  };
};

const tgcloudKicker: JobKicker = {
  async kick(delaySeconds = 0): Promise<void> {
    // Telegram Serverless caps delayed tasks at 24h; longer delays are picked up by the cron pump.
    if (delaySeconds > 86_400) return;
    await tasks.enqueue(
      'pump',
      {},
      delaySeconds > 0 ? { delay: Math.ceil(delaySeconds) } : undefined,
    );
  },
};

export function createTgCloudApp(config: TgCloudDeployConfig): OpenGenerateApp {
  return createApp({
    db: tgcloudDb,
    api: tgcloudApi,
    fetch: tgcloudFetch,
    kv: tgcloudKv,
    kicker: tgcloudKicker,
    secretBox: config.encryptionKey ? SecretBox.fromConfigString(config.encryptionKey) : undefined,
    logger: createConsoleLogger(config.logLevel, { runtime: 'tgcloud' }),
    superAdminIds: config.superAdminIds,
  });
}

export { tasks };
