import type { HttpFetch, HttpRequestInit, HttpResponseLike } from '@channel-pilot/core';

const MAX_RESPONSE_BYTES = 30 * 1024 * 1024; // Align with Telegram Serverless 30 MB cap.

export function createNodeFetch(defaultTimeoutMs = 20_000): HttpFetch {
  return async (url: string, init?: HttpRequestInit): Promise<HttpResponseLike> => {
    const res = await fetch(url, {
      method: init?.method ?? 'GET',
      headers: init?.headers,
      body: init?.body,
      signal: AbortSignal.timeout(init?.timeoutMs ?? defaultTimeoutMs),
    });

    const readText = async (): Promise<string> => {
      const lenHeader = res.headers.get('content-length');
      if (lenHeader && Number(lenHeader) > MAX_RESPONSE_BYTES) {
        throw new Error(`Response exceeds ${MAX_RESPONSE_BYTES} byte limit`);
      }
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.byteLength > MAX_RESPONSE_BYTES) {
        throw new Error(`Response exceeds ${MAX_RESPONSE_BYTES} byte limit`);
      }
      return new TextDecoder().decode(buf);
    };

    return {
      status: res.status,
      ok: res.ok,
      url: res.url,
      headers: { get: (name: string) => res.headers.get(name) },
      text: readText,
      async json<T = unknown>(): Promise<T> {
        return JSON.parse(await readText()) as T;
      },
    };
  };
}
