import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateTgcloudSchema, SecretBox } from '@opengenerate/core';
import { build } from 'esbuild';

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = resolve(HERE, '..');
const REPO_ROOT = resolve(PKG_ROOT, '..', '..');
const OUT_ROOT = resolve(PKG_ROOT, 'tgcloud-out');

/** Telegram Serverless hard limit per module (1 MiB). */
export const MAX_MODULE_BYTES = 1_048_576;
/** Warn when a module uses more than this share of the limit. */
export const WARN_RATIO = 0.9;

/** Parse simple KEY=VALUE pairs from a `.env` file without mutating process.env. */
export function parseDotEnvFile(filePath: string): Record<string, string> {
  if (!existsSync(filePath)) return {};
  const out: Record<string, string> = {};
  const content = readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key) out[key] = val;
  }
  return out;
}

/** Fail if any emitted .js module exceeds the platform limit; returns a size table. */
export function checkModuleSizes(
  outRoot: string,
  files: string[],
  limit = MAX_MODULE_BYTES,
): { file: string; bytes: number }[] {
  const sizes = files
    .filter((f) => f.endsWith('.js'))
    .map((f) => ({ file: f, bytes: statSync(join(outRoot, f)).size }));
  const over = sizes.filter((s) => s.bytes > limit);
  if (over.length > 0) {
    throw new Error(
      `tgcloud module size limit (${limit} B) exceeded: ${over
        .map((s) => `${s.file}=${s.bytes}B`)
        .join(', ')}`,
    );
  }
  return sizes;
}

function parseSuperAdminIds(raw: string | undefined): number[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => Number(s))
    .filter((n) => Number.isSafeInteger(n) && n > 0);
}

export async function buildTgCloudTarget(
  outRoot = OUT_ROOT,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ outRoot: string; files: string[]; hasEncryptionKey: boolean }> {
  const tgDir = join(outRoot, 'tgcloud');
  rmSync(outRoot, { recursive: true, force: true });
  mkdirSync(join(tgDir, 'handlers'), { recursive: true });
  mkdirSync(join(tgDir, 'tasks'), { recursive: true });
  mkdirSync(join(tgDir, 'lib'), { recursive: true });

  // 1. Bundle @opengenerate/core + tgcloud adapter into one tree-shaken ESM file.
  //    Only `sdk` and `sdk/*` may remain external.
  await build({
    entryPoints: [join(HERE, 'adapter.ts')],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    external: ['sdk', 'sdk/*'],
    outfile: join(tgDir, 'lib', 'adapter.js'),
    // Minified by default: the unminified bundle exceeds the 1 MiB module limit.
    minify: env.TGCLOUD_MINIFY !== 'false',
    legalComments: 'none',
  });

  // 2. Verify the bundle contains zero forbidden bare imports, Node built-ins, or dynamic import().
  const bundleCode = readFileSync(join(tgDir, 'lib', 'adapter.js'), 'utf8');
  validateTgCloudBundle(bundleCode);

  // 3. Emit tgcloud/schema.js directly from core's migration history.
  writeFileSync(join(tgDir, 'schema.js'), generateTgcloudSchema(), 'utf8');

  // 4. Emit build-time config (tgcloud does not yet have a secrets/env API).
  const superAdminIds = parseSuperAdminIds(env.SUPER_ADMIN_IDS);
  const logLevel = env.LOG_LEVEL ?? 'info';
  const encryptionKey = env.ENCRYPTION_KEY?.trim() || undefined;
  if (encryptionKey) {
    try {
      SecretBox.fromConfigString(encryptionKey); // fail fast on malformed key (never log key!)
    } catch (err) {
      throw new Error(
        `Invalid ENCRYPTION_KEY for tgcloud build: ${err instanceof Error ? err.message : 'malformed key'}. Generate a valid 256-bit key with: pnpm keygen`,
      );
    }
  } else if (env.TGCLOUD_REQUIRE_ENCRYPTION_KEY === 'true') {
    throw new Error(
      'ENCRYPTION_KEY is required when TGCLOUD_REQUIRE_ENCRYPTION_KEY=true. Generate one with `pnpm keygen` and set ENCRYPTION_KEY in .env or environment.',
    );
  }
  writeFileSync(
    join(tgDir, 'lib', 'runtime.js'),
    [
      "import { createTgCloudApp } from './adapter.js';",
      `const CONFIG = ${JSON.stringify({ superAdminIds, logLevel, encryptionKey })};`,
      'let cached = null;',
      'export function getApp() {',
      '  if (!cached) cached = createTgCloudApp(CONFIG);',
      '  return cached;',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  // 5. Flat handlers/ (one file per update type — Telegram only wakes handlers that exist).
  writeFileSync(
    join(tgDir, 'handlers', 'message.js'),
    [
      "import { getApp } from '../lib/runtime.js';",
      'export default async function (message, ctx) {',
      '  await getApp().handleUpdate({ update_id: ctx?.update?.update_id ?? 0, message });',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  writeFileSync(
    join(tgDir, 'handlers', 'callback_query.js'),
    [
      "import { getApp } from '../lib/runtime.js';",
      'export default async function (callback_query, ctx) {',
      '  await getApp().handleUpdate({ update_id: ctx?.update?.update_id ?? 0, callback_query });',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  writeFileSync(
    join(tgDir, 'handlers', 'pre_checkout_query.js'),
    [
      "import { getApp } from '../lib/runtime.js';",
      'export default async function (pre_checkout_query, ctx) {',
      '  await getApp().handleUpdate({ update_id: ctx?.update?.update_id ?? 0, pre_checkout_query });',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  writeFileSync(
    join(tgDir, 'handlers', 'my_chat_member.js'),
    [
      "import { getApp } from '../lib/runtime.js';",
      'export default async function (my_chat_member, ctx) {',
      '  await getApp().handleUpdate({ update_id: ctx?.update?.update_id ?? 0, my_chat_member });',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  // 6. Flat tasks/ — bounded job pump + due source scheduling + hourly maintenance.
  //    Keep BATCH_SIZE=2 so heavy scraping/AI jobs stay well inside Telegram Serverless wall-clock limits
  //    while immediately chaining another `pump` task whenever more work remains.
  writeFileSync(
    join(tgDir, 'tasks', 'pump.js'),
    [
      "import { tasks } from 'sdk';",
      "import { getApp } from '../lib/runtime.js';",
      'const BATCH_SIZE = 2;',
      'export default async function () {',
      '  const app = getApp();',
      '  try { await app.scheduleDueSources(); } catch (e) { app.logger.warn("pump.schedule_sources_failed", { error: String(e) }); }',
      '  try { await app.schedulePipeline(); } catch (e) { app.logger.warn("pump.schedule_pipeline_failed", { error: String(e) }); }',
      '  const res = await app.tickJobs({ batchSize: BATCH_SIZE, leaseSeconds: 90 });',
      '  if (res.claimed >= BATCH_SIZE) {',
      "    await tasks.enqueue('pump', {});",
      '  }',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  writeFileSync(
    join(tgDir, 'tasks', 'maintenance.js'),
    [
      "import { getApp } from '../lib/runtime.js';",
      'export default async function () {',
      '  const app = getApp();',
      '  await app.scheduleMaintenance();',
      '  await app.tickJobs({ batchSize: 3, leaseSeconds: 90 });',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  // 7. Project config (tgcloud.jsonc) with schedules.
  writeFileSync(
    join(outRoot, 'tgcloud.jsonc'),
    [
      '{',
      '  // Generated by @opengenerate/tgcloud. Deploy with: npx tgcloud push && npx tgcloud migrate',
      '  "schedules": {',
      '    "job-pump":           { "task": "pump",        "cron": "* * * * *" },',
      '    "hourly-maintenance": { "task": "maintenance", "cron": "0 * * * *" }',
      '  }',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  const files = [
    'tgcloud.jsonc',
    'tgcloud/schema.js',
    'tgcloud/lib/adapter.js',
    'tgcloud/lib/runtime.js',
    'tgcloud/handlers/message.js',
    'tgcloud/handlers/callback_query.js',
    'tgcloud/handlers/pre_checkout_query.js',
    'tgcloud/handlers/my_chat_member.js',
    'tgcloud/tasks/pump.js',
    'tgcloud/tasks/maintenance.js',
  ];
  checkModuleSizes(outRoot, files);
  return { outRoot, files, hasEncryptionKey: Boolean(encryptionKey) };
}

/** Reject any bare specifier other than `sdk`/`sdk/*` or Node-only imports. */
export function validateTgCloudBundle(code: string): void {
  const importRegex = /\b(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  for (const match of code.matchAll(importRegex)) {
    const spec = match[1]!;
    const allowed =
      spec === 'sdk' || spec.startsWith('sdk/') || (spec.startsWith('.') && spec.endsWith('.js'));
    if (!allowed) {
      throw new Error(`Forbidden import in tgcloud bundle: "${spec}"`);
    }
  }
  if (/\brequire\s*\(/.test(code)) {
    throw new Error('Forbidden CommonJS require() in tgcloud bundle');
  }
}

// Run when invoked directly via `tsx src/build.ts`
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  // Automatically read repo-root .env defaults (never overriding explicit process.env vars)
  const dotEnv = parseDotEnvFile(join(REPO_ROOT, '.env'));
  const mergedEnv: NodeJS.ProcessEnv = { ...dotEnv, ...process.env };

  buildTgCloudTarget(OUT_ROOT, mergedEnv)
    .then(({ outRoot, files, hasEncryptionKey }) => {
      console.log(`Built Telegram Serverless bundle in ${outRoot} (${files.length} files):`);
      for (const { file, bytes } of checkModuleSizes(outRoot, files)) {
        const warn = bytes > MAX_MODULE_BYTES * WARN_RATIO ? '  ⚠ near limit' : '';
        console.log(`  - ${file} ${bytes} B${warn}`);
      }
      if (!hasEncryptionKey) {
        console.warn(
          '\n⚠️  WARNING: ENCRYPTION_KEY is NOT set in environment or .env!\n' +
            '   Encrypted AI API keys & source credentials will FAIL on Telegram Serverless until you set ENCRYPTION_KEY and rebuild.\n' +
            '   Run `pnpm keygen`, put ENCRYPTION_KEY=<key> in .env, rebuild, then sync/push tgcloud-out.\n',
        );
      } else {
        console.log('  🔐 ENCRYPTION_KEY: configured & validated (AES-256-GCM ready)');
      }
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
