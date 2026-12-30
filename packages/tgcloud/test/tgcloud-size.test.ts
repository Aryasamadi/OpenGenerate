import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildTgCloudTarget, checkModuleSizes, MAX_MODULE_BYTES } from '../src/build.js';

describe('tgcloud module size limit', () => {
  it('keeps every generated module under 1 MiB (with headroom)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tgc-size-'));
    try {
      const { outRoot, files } = await buildTgCloudTarget(dir, {});
      const sizes = checkModuleSizes(outRoot, files);
      for (const s of sizes) expect(s.bytes).toBeLessThan(MAX_MODULE_BYTES * 0.9);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('fails the build when a module exceeds the limit', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tgc-size-'));
    try {
      const { outRoot, files } = await buildTgCloudTarget(dir, {});
      expect(() => checkModuleSizes(outRoot, files, 1000)).toThrow(/size limit/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
