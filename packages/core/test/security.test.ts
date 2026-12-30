import {
  decodeBase64Url,
  encodeBase64Url,
  redact,
  SecretBox,
  sha256Hex,
  timingSafeEqual,
} from '@channel-pilot/core';
import { describe, expect, it } from 'vitest';

describe('security primitives', () => {
  it('round-trips base64url across arbitrary lengths', () => {
    for (const len of [0, 1, 2, 3, 4, 15, 32, 65]) {
      const buf = new Uint8Array(len);
      crypto.getRandomValues(buf);
      const encoded = encodeBase64Url(buf);
      expect(encoded).toMatch(/^[A-Za-z0-9_-]*$/);
      expect(decodeBase64Url(encoded)).toEqual(buf);
    }
  });

  it('encrypts/decrypts with AAD tenant binding and supports key rotation', async () => {
    const k1 = decodeBase64Url(SecretBox.generateKeyBase64());
    const k2 = decodeBase64Url(SecretBox.generateKeyBase64());

    const boxV1 = new SecretBox(1, { 1: k1 });
    const env = await boxV1.encrypt('sk-live-secret-key', 'channel:77');
    expect(env.startsWith('v1:')).toBe(true);
    expect(env).not.toContain('sk-live');

    // Correct AAD succeeds
    expect(await boxV1.decrypt(env, 'channel:77')).toBe('sk-live-secret-key');
    // Wrong AAD (cross-tenant replay) fails
    await expect(boxV1.decrypt(env, 'channel:88')).rejects.toThrow();

    // Key rotation: v2 active can still decrypt v1 envelopes and mints v2 envelopes
    const boxV2 = new SecretBox(2, { 1: k1, 2: k2 });
    expect(await boxV2.decrypt(env, 'channel:77')).toBe('sk-live-secret-key');
    const env2 = await boxV2.encrypt('new-secret', 'channel:77');
    expect(env2.startsWith('v2:')).toBe(true);
    expect(await boxV2.decrypt(env2, 'channel:77')).toBe('new-secret');
  });

  it('compares secrets in constant time and hashes with sha256', async () => {
    expect(timingSafeEqual('abc123', 'abc123')).toBe(true);
    expect(timingSafeEqual('abc123', 'abc124')).toBe(false);
    expect(timingSafeEqual('short', 'much-longer')).toBe(false);
    expect(await sha256Hex('hello')).toBe(
      '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
    );
  });

  it('redacts secret keys and embedded Telegram bot tokens in logs', () => {
    const out = redact({
      apiKey: 'sk-123',
      nested: { webhook_secret: 'shh', safe: 'ok' },
      err: 'POST https://api.telegram.org/bot123456789:AAH_abcdefghijklmnopqrstuvwxyz123/sendMessage failed',
    }) as Record<string, unknown>;
    expect(out.apiKey).toBe('[REDACTED]');
    expect((out.nested as Record<string, unknown>).webhook_secret).toBe('[REDACTED]');
    expect((out.nested as Record<string, unknown>).safe).toBe('ok');
    expect(out.err).not.toContain('AAH_');
    expect(out.err).toContain('[REDACTED_TOKEN]');
  });
});
