/**
 * Ambient type declarations for the Telegram Serverless (`sdk`) runtime modules.
 * Reference: https://core.telegram.org/bots/serverless (Dec 8, 2026 / CLI 0.3.0).
 */

declare module 'sdk' {
  export interface TgCloudRunResult {
    rowsAffected: number;
    lastInsertRowid: number;
    rows: Record<string, unknown>[];
  }

  export const db: {
    all(sql: string, params?: Record<string, unknown>): Promise<Record<string, unknown>[]>;
    get(sql: string, params?: Record<string, unknown>): Promise<Record<string, unknown> | null>;
    run(sql: string, params?: Record<string, unknown>): Promise<TgCloudRunResult>;
  };

  export const api: Record<string, (params?: Record<string, unknown>) => Promise<unknown>>;

  export class BotApiError extends Error {
    readonly code: number;
    readonly description: string;
    readonly method: string;
    readonly parameters?: { retry_after?: number; migrate_to_chat_id?: number };
  }

  export class InputFile {
    constructor(bytes: Uint8Array, filename: string, opts?: { type?: string });
  }

  export interface TgCloudFetchResponse {
    status: number;
    statusText: string;
    ok: boolean;
    url: string;
    headers: { get(name: string): string | null };
    text(): Promise<string>;
    json(): Promise<unknown>;
    arrayBuffer?(): Promise<ArrayBuffer>;
  }

  export function fetch(
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: unknown },
  ): Promise<TgCloudFetchResponse>;

  export const kv: {
    get(key: string, opts?: { consistent?: boolean }): Promise<unknown>;
    set(key: string, value: unknown, opts?: { ttl?: number }): Promise<void>;
    delete(key: string): Promise<void>;
  };

  export const tasks: {
    enqueue(
      name: string,
      input?: Record<string, unknown>,
      opts?: { delay?: number; at?: number | Date },
    ): Promise<void>;
  };
}
