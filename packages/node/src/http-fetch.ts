import { lookup } from 'node:dns/promises';
import {
  assertPublicHttpUrl,
  type HttpFetch,
  type HttpRequestInit,
  type HttpResponseLike,
  isPrivateOrReservedIp,
  parseIpv4ToUint32,
  resolveHttpUrl,
} from '@opengenerate/core';

const ABSOLUTE_MAX_RESPONSE_BYTES = 30 * 1024 * 1024; // Align with Telegram Serverless 30 MB cap.
const DEFAULT_MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export interface NodeFetchOptions {
  defaultTimeoutMs?: number;
  allowPrivateHosts?: boolean;
  maxRedirects?: number;
  defaultMaxBytes?: number;
}

/**
 * SSRF-hardened Node.js HTTP client:
 * - Enforces public http/https URLs syntactically AND via DNS A/AAAA resolution on EVERY hop.
 * - Follows redirects manually (max 5), re-validating each target & stripping sensitive auth headers cross-origin.
 * - Streams response body with an incremental byte limit so hostile streams cannot exhaust memory.
 */
export function createNodeFetch(options?: number | NodeFetchOptions): HttpFetch {
  const opts: NodeFetchOptions =
    typeof options === 'number' ? { defaultTimeoutMs: options } : (options ?? {});
  const defaultTimeoutMs = opts.defaultTimeoutMs ?? 20_000;
  const allowPrivateHosts = opts.allowPrivateHosts ?? false;
  const maxRedirects = opts.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const defaultMaxBytes = opts.defaultMaxBytes ?? ABSOLUTE_MAX_RESPONSE_BYTES;

  return async (url: string, init?: HttpRequestInit): Promise<HttpResponseLike> => {
    const timeoutMs = init?.timeoutMs ?? defaultTimeoutMs;
    const maxBytes = Math.min(
      ABSOLUTE_MAX_RESPONSE_BYTES,
      Math.max(1024, init?.maxBytes ?? defaultMaxBytes),
    );
    const deadline = Date.now() + timeoutMs;

    let currentUrl = url;
    let method = (init?.method ?? 'GET').toUpperCase();
    let body = init?.body;
    let headers: Record<string, string> = { ...(init?.headers ?? {}) };
    let initialOrigin: string | null = null;

    for (let hop = 0; hop <= maxRedirects; hop++) {
      const parsed = await assertSafeHop(currentUrl, allowPrivateHosts);
      if (initialOrigin === null) initialOrigin = parsed.origin;
      else if (parsed.origin !== initialOrigin) {
        // Strip sensitive credentials when redirected to a different origin.
        headers = stripSensitiveHeaders(headers);
      }

      const remainingMs = Math.max(100, deadline - Date.now());
      const res = await fetch(parsed.href, {
        method,
        headers,
        body: method === 'GET' || method === 'HEAD' ? undefined : body,
        redirect: 'manual',
        signal: AbortSignal.timeout(remainingMs),
      });

      if (REDIRECT_STATUSES.has(res.status)) {
        const location = res.headers.get('location');
        // Drain/cancel redirect body so socket is released promptly.
        await res.body?.cancel().catch(() => undefined);
        if (!location) {
          throw new Error(`Redirect HTTP ${res.status} missing Location header`);
        }
        if (hop === maxRedirects) {
          throw new Error(`Too many redirects (max ${maxRedirects})`);
        }
        const next = resolveHttpUrl(parsed.href, location);
        if (!next) {
          throw new Error(`Invalid redirect target: ${location}`);
        }
        if (
          res.status === 303 ||
          ((res.status === 301 || res.status === 302) && method === 'POST')
        ) {
          method = 'GET';
          body = undefined;
        }
        currentUrl = next;
        continue;
      }

      const readBytes = async (): Promise<Uint8Array> => readLimitedBytes(res, maxBytes);
      const readText = async (): Promise<string> => new TextDecoder().decode(await readBytes());
      return {
        status: res.status,
        ok: res.ok,
        url: res.url || parsed.href,
        headers: { get: (name: string) => res.headers.get(name) },
        text: readText,
        bytes: readBytes,
        async json<T = unknown>(): Promise<T> {
          return JSON.parse(await readText()) as T;
        },
      };
    }

    throw new Error(`Too many redirects (max ${maxRedirects})`);
  };
}

async function assertSafeHop(url: string, allowPrivateHosts: boolean) {
  const parsed = assertPublicHttpUrl(url, { allowPrivate: allowPrivateHosts });
  if (allowPrivateHosts) return parsed;

  // If hostname is not an IP literal, resolve all DNS A/AAAA addresses and block private targets.
  const isIpLiteral = parsed.isIpv6 || parseIpv4ToUint32(parsed.host) !== null;
  if (!isIpLiteral) {
    const records = await lookup(parsed.host, { all: true, verbatim: true });
    if (records.length === 0) {
      throw new Error(`DNS resolution returned no records for ${parsed.host}`);
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        throw new Error(`SSRF blocked: host "${parsed.host}" resolved to private/reserved address`);
      }
    }
  }

  return parsed;
}

function stripSensitiveHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    const lower = k.toLowerCase();
    if (lower === 'authorization' || lower === 'cookie' || lower === 'proxy-authorization') {
      continue;
    }
    out[k] = v;
  }
  return out;
}

async function readLimitedBytes(res: Response, maxBytes: number): Promise<Uint8Array> {
  const lenHeader = res.headers.get('content-length');
  if (lenHeader && Number(lenHeader) > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(`Response exceeds ${maxBytes} byte limit`);
  }

  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`Response exceeds ${maxBytes} byte limit`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}
