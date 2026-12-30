import {
  type BotApi,
  type BotMethod,
  type BotParams,
  type BotResult,
  TelegramApiError,
  type UploadFile,
} from '@channel-pilot/core';

interface TelegramEnvelope<T> {
  ok: boolean;
  result?: T;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number; migrate_to_chat_id?: number };
}

function isUploadFile(value: unknown): value is UploadFile {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { kind?: unknown }).kind === 'upload' &&
    (value as { bytes?: unknown }).bytes instanceof Uint8Array
  );
}

function hasUpload(value: unknown): boolean {
  if (isUploadFile(value)) return true;
  if (Array.isArray(value)) return value.some(hasUpload);
  if (value && typeof value === 'object') {
    return Object.values(value).some(hasUpload);
  }
  return false;
}

/**
 * Telegram Bot API HTTP adapter for Node.js.
 * Supports both JSON calls and multipart/form-data file uploads (including nested
 * InputMedia arrays using Telegram's `attach://<name>` protocol).
 */
export class HttpBotApi implements BotApi {
  private readonly baseUrl: string;

  constructor(
    token: string,
    apiBase = 'https://api.telegram.org',
    private readonly defaultTimeoutMs = 30_000,
  ) {
    this.baseUrl = `${apiBase.replace(/\/+$/, '')}/bot${token}`;
  }

  async call<M extends BotMethod>(method: M, params?: BotParams<M>): Promise<BotResult<M>> {
    const url = `${this.baseUrl}/${String(method)}`;
    const timeoutMs =
      method === 'getUpdates' &&
      params &&
      typeof (params as { timeout?: number }).timeout === 'number'
        ? ((params as { timeout: number }).timeout + 15) * 1000
        : this.defaultTimeoutMs;

    let res: Response;
    if (params && hasUpload(params)) {
      const form = buildMultipart(params as Record<string, unknown>);
      res = await fetch(url, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } else {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params ?? {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
    }

    const body = (await res.json()) as TelegramEnvelope<BotResult<M>>;
    if (!body.ok) {
      throw new TelegramApiError(
        String(method),
        body.error_code ?? res.status,
        body.description ?? res.statusText,
        body.parameters ?? {},
      );
    }
    return body.result as BotResult<M>;
  }
}

function buildMultipart(params: Record<string, unknown>): FormData {
  const form = new FormData();
  let attachIndex = 0;

  const replaceUploads = (value: unknown): unknown => {
    if (isUploadFile(value)) {
      const key = `file_${attachIndex++}`;
      const bytesCopy = new Uint8Array(value.bytes);
      form.append(
        key,
        new Blob([bytesCopy], { type: value.mimeType ?? 'application/octet-stream' }),
        value.filename,
      );
      return `attach://${key}`;
    }
    if (Array.isArray(value)) return value.map(replaceUploads);
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) {
        if (v !== undefined) out[k] = replaceUploads(v);
      }
      return out;
    }
    return value;
  };

  for (const [key, val] of Object.entries(params)) {
    if (val === undefined) continue;
    if (isUploadFile(val)) {
      const bytesCopy = new Uint8Array(val.bytes);
      form.append(
        key,
        new Blob([bytesCopy], { type: val.mimeType ?? 'application/octet-stream' }),
        val.filename,
      );
    } else if (typeof val === 'object' && val !== null) {
      form.append(key, JSON.stringify(replaceUploads(val)));
    } else {
      form.append(key, String(val));
    }
  }
  return form;
}
