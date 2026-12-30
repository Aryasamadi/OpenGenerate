/**
 * Ports: the only way core talks to the outside world. Each runtime target
 * (Node, Telegram Serverless, ...) provides adapters implementing these.
 */

/** A primitive value that can be bound to a SQL parameter on every dialect. */
export type SqlValue = string | number | bigint | null | Uint8Array;

export interface SqlRunResult {
  rowsAffected: number;
  /** Rows produced by a RETURNING clause, if any. */
  rows: Record<string, unknown>[];
}

export type SqlDialect = 'sqlite' | 'postgres';

/**
 * Minimal SQL executor. Statements use `?` positional placeholders; adapters
 * translate them to the native form (`$1` for Postgres, `:p1` for tgcloud).
 *
 * There is intentionally NO transaction API: Telegram Serverless does not document
 * one, so every invariant in core must hold with single-statement atomicity
 * (see docs/adr/0003-data-integrity-without-transactions.md).
 */
export interface SqlDriver {
  readonly dialect: SqlDialect;
  all<T = Record<string, unknown>>(sql: string, params?: readonly SqlValue[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, params?: readonly SqlValue[]): Promise<T | null>;
  run(sql: string, params?: readonly SqlValue[]): Promise<SqlRunResult>;
}

/** Small durable key-value store (sessions, rate limits, short locks). */
export interface KvStore {
  get<T = unknown>(key: string): Promise<T | null>;
  /** ttlSeconds: optional expiry. Values must be JSON-serialisable and small (<= 64 KB). */
  set(key: string, value: unknown, ttlSeconds?: number): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface Clock {
  /** Current time in unix seconds. */
  now(): number;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface Logger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
  child(fields: Record<string, unknown>): Logger;
}

export interface HttpResponseLike {
  status: number;
  ok: boolean;
  url: string;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  json<T = unknown>(): Promise<T>;
  /** Optional binary body reader used for uploading hotlink-protected photos/videos to Telegram. */
  bytes?(): Promise<Uint8Array>;
}

export interface HttpRequestInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  /** Best effort: not enforceable on runtimes without AbortController (tgcloud). */
  timeoutMs?: number;
  /** Optional response size cap in bytes (enforced on streaming runtimes like Node). */
  maxBytes?: number;
}

/** Outbound HTTP. On tgcloud this is the sdk `fetch`; on Node a guarded global fetch. */
export type HttpFetch = (url: string, init?: HttpRequestInit) => Promise<HttpResponseLike>;

/** Wake-up hint: asks the runtime to process due jobs soon. Never required for correctness. */
export interface JobKicker {
  kick(delaySeconds?: number): Promise<void>;
}
