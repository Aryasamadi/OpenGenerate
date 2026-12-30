/**
 * Globals that exist in EVERY supported runtime, including the Telegram Serverless
 * V8 isolate (see docs/adr/0002-runtime-constraints.md).
 *
 * Shared code is type-checked against ONLY these declarations plus the ES2023 lib.
 * Deliberately absent: setTimeout/setInterval, URL/URLSearchParams, atob/btoa,
 * AbortController, Blob, Headers, structuredClone, Buffer, process and global fetch.
 * Anything I/O-related reaches core through a port instead.
 */

declare global {
  interface Console {
    debug(...data: unknown[]): void;
    info(...data: unknown[]): void;
    log(...data: unknown[]): void;
    warn(...data: unknown[]): void;
    error(...data: unknown[]): void;
  }
  var console: Console;

  class TextEncoder {
    encode(input?: string): Uint8Array;
  }
  class TextDecoder {
    constructor(label?: string, options?: { fatal?: boolean });
    decode(input?: Uint8Array): string;
  }

  type BufferSource = ArrayBuffer | ArrayBufferView;

  interface CryptoKey {
    readonly type: string;
    readonly algorithm: unknown;
  }

  interface SubtleCrypto {
    digest(algorithm: string | { name: string }, data: BufferSource): Promise<ArrayBuffer>;
    importKey(
      format: 'raw',
      keyData: BufferSource,
      algorithm: string | { name: string; hash?: string; length?: number },
      extractable: boolean,
      keyUsages: string[],
    ): Promise<CryptoKey>;
    encrypt(
      algorithm: { name: string; iv: BufferSource; additionalData?: BufferSource },
      key: CryptoKey,
      data: BufferSource,
    ): Promise<ArrayBuffer>;
    decrypt(
      algorithm: { name: string; iv: BufferSource; additionalData?: BufferSource },
      key: CryptoKey,
      data: BufferSource,
    ): Promise<ArrayBuffer>;
    sign(
      algorithm: string | { name: string },
      key: CryptoKey,
      data: BufferSource,
    ): Promise<ArrayBuffer>;
  }

  interface Crypto {
    readonly subtle: SubtleCrypto;
    getRandomValues<T extends ArrayBufferView>(array: T): T;
    randomUUID(): string;
  }
  var crypto: Crypto;
}

export {};
