/**
 * Runtime-neutral cryptography using ONLY WebCrypto (`crypto.subtle`) and
 * pure Uint8Array encoders — no `Buffer`, no `atob`/`btoa`, no `node:crypto`.
 */

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64_ALPHABET.length; i++) {
    table[B64_ALPHABET.charCodeAt(i)] = i;
  }
  return table;
})();

export function encodeBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += B64_ALPHABET[(triple >> 18) & 63];
    out += B64_ALPHABET[(triple >> 12) & 63];
    if (i + 1 < bytes.length) out += B64_ALPHABET[(triple >> 6) & 63];
    if (i + 2 < bytes.length) out += B64_ALPHABET[triple & 63];
  }
  return out;
}

export function decodeBase64Url(str: string): Uint8Array {
  const clean = str.replace(/=+$/, '');
  const len = clean.length;
  if (len % 4 === 1) throw new Error('Invalid base64url length');
  const outLen = Math.floor((len * 3) / 4);
  const out = new Uint8Array(outLen);
  let pos = 0;
  for (let i = 0; i < len; i += 4) {
    const v0 = lookupB64(clean.charCodeAt(i));
    const v1 = lookupB64(clean.charCodeAt(i + 1));
    const v2 = i + 2 < len ? lookupB64(clean.charCodeAt(i + 2)) : 0;
    const v3 = i + 3 < len ? lookupB64(clean.charCodeAt(i + 3)) : 0;
    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    out[pos++] = (triple >> 16) & 255;
    if (i + 2 < len) out[pos++] = (triple >> 8) & 255;
    if (i + 3 < len) out[pos++] = triple & 255;
  }
  return out;
}

function lookupB64(code: number): number {
  const v = code < 128 ? B64_LOOKUP[code]! : -1;
  if (v < 0) throw new Error('Invalid base64url character');
  return v;
}

export function encodeHex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return encodeHex(new Uint8Array(digest));
}

/** Constant-time string comparison (UTF-8 bytes) for webhook secrets and tokens. */
export function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ba.length, bb.length);
  let diff = ba.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ba[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

/**
 * Versioned AES-256-GCM secret box for API keys & source credentials.
 * Format: `v<keyVersion>:<base64url(iv12)>.<base64url(ciphertext+tag16)>`.
 * Optional `aad` (associated authenticated data, e.g. `channel:42`) prevents
 * cross-tenant ciphertext swapping in the database.
 */
type AesKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

export class SecretBox {
  private readonly keys = new Map<number, Promise<AesKey>>();

  constructor(
    private readonly activeVersion: number,
    rawKeys: Record<number, Uint8Array>,
  ) {
    if (!rawKeys[activeVersion]) {
      throw new Error(`Active encryption key version ${activeVersion} missing`);
    }
    for (const [verStr, raw] of Object.entries(rawKeys)) {
      if (raw.byteLength !== 32) {
        throw new Error(`Encryption key v${verStr} must be exactly 32 bytes (256 bits)`);
      }
      const ver = Number(verStr);
      this.keys.set(
        ver,
        crypto.subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, false, [
          'encrypt',
          'decrypt',
        ]),
      );
    }
  }

  static fromBase64Key(base64UrlKey: string, version = 1): SecretBox {
    return new SecretBox(version, { [version]: decodeBase64Url(base64UrlKey) });
  }

  static generateKeyBase64(): string {
    const raw = new Uint8Array(32);
    crypto.getRandomValues(raw);
    return encodeBase64Url(raw);
  }

  async encrypt(plaintext: string, aad?: string): Promise<string> {
    const key = await this.keys.get(this.activeVersion)!;
    const iv = new Uint8Array(12);
    crypto.getRandomValues(iv);
    const enc = new TextEncoder();
    const ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad ? enc.encode(aad) : undefined },
      key,
      enc.encode(plaintext),
    );
    return `v${this.activeVersion}:${encodeBase64Url(iv)}.${encodeBase64Url(new Uint8Array(ct))}`;
  }

  async decrypt(envelope: string, aad?: string): Promise<string> {
    const colon = envelope.indexOf(':');
    const dot = envelope.indexOf('.', colon + 1);
    if (!envelope.startsWith('v') || colon < 2 || dot < colon + 2) {
      throw new Error('Malformed secret envelope');
    }
    const version = Number(envelope.slice(1, colon));
    const keyPromise = this.keys.get(version);
    if (!keyPromise) throw new Error(`Unknown encryption key version v${version}`);
    const iv = decodeBase64Url(envelope.slice(colon + 1, dot));
    const ct = decodeBase64Url(envelope.slice(dot + 1));
    const enc = new TextEncoder();
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aad ? enc.encode(aad) : undefined },
      await keyPromise,
      ct,
    );
    return new TextDecoder().decode(new Uint8Array(pt));
  }
}
