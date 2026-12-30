import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  createApp,
  createConsoleLogger,
  exportPortableSnapshot,
  importPortableSnapshot,
  type MigratableDriver,
  migrate,
  migrations,
  type PortableSnapshot,
  SecretBox,
} from '@opengenerate/core';
import { loadConfig } from './config.js';
import { PostgresDriver } from './drivers/postgres.js';
import { SqliteDriver } from './drivers/sqlite.js';
import { createNodeFetch } from './http-fetch.js';
import { PollingLoop, startHttpServer, WorkerLoop } from './server.js';
import { HttpBotApi } from './telegram-http.js';

interface ManagedDriver extends MigratableDriver {
  ping(): Promise<void>;
  close(): Promise<void>;
}

function openDriver(databaseUrl: string | undefined, sqlitePath: string): ManagedDriver {
  if (databaseUrl) return new PostgresDriver(databaseUrl);
  return new SqliteDriver(sqlitePath);
}

function resolveDbArgs(): { databaseUrl: string | undefined; sqlitePath: string } {
  return {
    databaseUrl: process.env.DATABASE_URL?.trim() || undefined,
    sqlitePath: process.env.SQLITE_PATH?.trim() || './data/opengenerate.db',
  };
}

async function cmdKeygen(): Promise<void> {
  console.log(SecretBox.generateKeyBase64());
}

async function cmdMigrate(): Promise<void> {
  const logger = createConsoleLogger((process.env.LOG_LEVEL as 'info') ?? 'info');
  const { databaseUrl, sqlitePath } = resolveDbArgs();
  const driver = openDriver(databaseUrl, sqlitePath);
  try {
    const res = await migrate(driver, Math.floor(Date.now() / 1000));
    logger.info('db.migrated', { dialect: driver.dialect, ...res });
  } finally {
    await driver.close();
  }
}

async function cmdBackup(args: string[]): Promise<void> {
  const portable = args.includes('--portable');
  const dest = args.find((a) => !a.startsWith('--'));
  const { databaseUrl, sqlitePath } = resolveDbArgs();

  if (portable || databaseUrl) {
    const out = dest ?? `./data/opengenerate-snapshot-${Math.floor(Date.now() / 1000)}.json`;
    await cmdExport([out, ...args.filter((a) => a.startsWith('--') && a !== '--portable')]);
    return;
  }

  const out = dest ?? `./data/backup-${Math.floor(Date.now() / 1000)}.db`;
  mkdirSync(dirname(resolve(out)), { recursive: true });
  const driver = new SqliteDriver(sqlitePath);
  try {
    await driver.backupTo(out);
    console.log(`Online SQLite backup written to ${out}`);
  } finally {
    await driver.close();
  }
}

async function cmdRestore(args: string[]): Promise<void> {
  const srcPath = args.find((a) => !a.startsWith('--'));
  if (!srcPath) {
    console.error('Usage: opengenerate restore <backup.db>');
    process.exitCode = 1;
    return;
  }
  const { databaseUrl, sqlitePath } = resolveDbArgs();
  if (databaseUrl) {
    console.error(
      'Binary SQLite restore cannot be used with DATABASE_URL (PostgreSQL). Use `opengenerate import <snapshot.json> --replace` or `psql "$DATABASE_URL" < backup.sql`.',
    );
    process.exitCode = 1;
    return;
  }
  const absSrc = resolve(srcPath);
  if (!existsSync(absSrc)) {
    console.error(`Backup file not found: ${absSrc}`);
    process.exitCode = 1;
    return;
  }

  // Validate backup integrity before touching the live database file.
  const verifyDriver = new SqliteDriver(absSrc);
  try {
    const check = await verifyDriver.get<{ integrity_check: string }>('PRAGMA integrity_check');
    if (check?.integrity_check !== 'ok') {
      throw new Error(`SQLite integrity check failed: ${check?.integrity_check ?? 'unknown'}`);
    }
  } finally {
    await verifyDriver.close();
  }

  const absTarget = resolve(sqlitePath);
  mkdirSync(dirname(absTarget), { recursive: true });
  if (existsSync(absTarget)) {
    const safetyCopy = `${absTarget}.pre-restore-${Math.floor(Date.now() / 1000)}`;
    copyFileSync(absTarget, safetyCopy);
    console.log(`Existing database copied to ${safetyCopy}`);
  }
  copyFileSync(absSrc, absTarget);
  console.log(`Restored SQLite database from ${absSrc} -> ${absTarget}`);
}

async function cmdExport(args: string[]): Promise<void> {
  const redactSecrets = args.includes('--redact-secrets');
  const includeEphemeral = args.includes('--include-ephemeral');
  const dest =
    args.find((a) => !a.startsWith('--')) ??
    `./data/opengenerate-export-${Math.floor(Date.now() / 1000)}.json`;

  const { databaseUrl, sqlitePath } = resolveDbArgs();
  const driver = openDriver(databaseUrl, sqlitePath);
  try {
    await migrate(driver, Math.floor(Date.now() / 1000));
    const snapshot = await exportPortableSnapshot(driver, { redactSecrets, includeEphemeral });
    const absDest = resolve(dest);
    mkdirSync(dirname(absDest), { recursive: true });
    writeFileSync(absDest, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
    const totalRows = Object.values(snapshot.rowCounts).reduce((a, b) => a + b, 0);
    console.log(
      `Portable snapshot exported to ${absDest}\n` +
        `  dialect=${snapshot.sourceDialect} migration=${snapshot.latestMigration} tables=${Object.keys(snapshot.tables).length} rows=${totalRows} redacted=${snapshot.redactedSecrets}\n` +
        `  sha256=${snapshot.sha256}`,
    );
  } finally {
    await driver.close();
  }
}

async function cmdImport(args: string[]): Promise<void> {
  const replace = args.includes('--replace');
  const srcPath = args.find((a) => !a.startsWith('--'));
  if (!srcPath) {
    console.error('Usage: opengenerate import <snapshot.json> [--replace]');
    process.exitCode = 1;
    return;
  }
  const absSrc = resolve(srcPath);
  if (!existsSync(absSrc)) {
    console.error(`Snapshot file not found: ${absSrc}`);
    process.exitCode = 1;
    return;
  }
  const snapshot = JSON.parse(readFileSync(absSrc, 'utf8')) as PortableSnapshot;
  const { databaseUrl, sqlitePath } = resolveDbArgs();
  const driver = openDriver(databaseUrl, sqlitePath);
  try {
    const res = await importPortableSnapshot(driver, snapshot, {
      mode: replace ? 'replace' : 'merge',
    });
    console.log(
      `Portable snapshot imported from ${absSrc}\n` +
        `  dialect=${res.dialect} mode=${res.mode} tables=${res.tablesImported} inserted=${res.rowsInserted} skipped=${res.rowsSkipped} sequencesSynced=${res.sequencesSynced}`,
    );
  } finally {
    await driver.close();
  }
}

async function cmdDoctor(): Promise<void> {
  const checks: Array<{ ok: boolean; warn?: boolean; label: string; detail: string }> = [];

  // 1. Node.js version
  const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
  const nodeOk = major > 22 || (major === 22 && minor >= 13);
  checks.push({
    ok: nodeOk,
    label: 'Node.js runtime',
    detail: `v${process.versions.node} (requires >=22.13)`,
  });

  // 2. BOT_TOKEN
  const hasBotToken = Boolean(process.env.BOT_TOKEN?.trim());
  checks.push({
    ok: hasBotToken,
    label: 'BOT_TOKEN',
    detail: hasBotToken ? 'configured' : 'missing (required to start bot)',
  });

  // 3. ENCRYPTION_KEY
  const rawKey = process.env.ENCRYPTION_KEY?.trim();
  if (!rawKey) {
    checks.push({
      ok: true,
      warn: true,
      label: 'ENCRYPTION_KEY',
      detail: 'not set (ephemeral key will break stored AI/source secrets across restarts!)',
    });
  } else {
    try {
      SecretBox.fromConfigString(rawKey);
      checks.push({ ok: true, label: 'ENCRYPTION_KEY', detail: 'valid 256-bit key' });
    } catch (err) {
      checks.push({
        ok: false,
        label: 'ENCRYPTION_KEY',
        detail: err instanceof Error ? err.message : 'invalid key',
      });
    }
  }

  // 4. Webhook secret check when webhook mode is configured
  const runMode = process.env.RUN_MODE ?? 'polling';
  if (runMode === 'webhook') {
    const hasUrl = Boolean(process.env.WEBHOOK_URL?.trim());
    const hasSecret = (process.env.WEBHOOK_SECRET?.trim().length ?? 0) >= 16;
    checks.push({
      ok: hasUrl && hasSecret,
      label: 'Webhook security',
      detail:
        hasUrl && hasSecret
          ? 'WEBHOOK_URL & >=16-char WEBHOOK_SECRET set'
          : 'WEBHOOK_URL and WEBHOOK_SECRET (>=16 chars) are required in webhook mode',
    });
  } else {
    checks.push({ ok: true, label: 'Ingress mode', detail: 'long-polling' });
  }

  // 5. SSRF protection status
  const allowPrivate = process.env.ALLOW_PRIVATE_SOURCE_URLS === 'true';
  checks.push({
    ok: true,
    warn: allowPrivate,
    label: 'SSRF protection',
    detail: allowPrivate
      ? 'ALLOW_PRIVATE_SOURCE_URLS=true (ensure this host is isolated)'
      : 'enabled (blocking loopback/RFC1918/metadata IPs)',
  });

  // 6. Database connectivity & migration status
  const { databaseUrl, sqlitePath } = resolveDbArgs();
  const driver = openDriver(databaseUrl, sqlitePath);
  try {
    await driver.ping();
    let appliedCount = 0;
    try {
      const row = await driver.get<{ n: number }>('SELECT COUNT(*) AS n FROM schema_migrations');
      appliedCount = Number(row?.n ?? 0);
    } catch {
      appliedCount = 0;
    }
    const pending = Math.max(0, migrations.length - appliedCount);
    checks.push({
      ok: true,
      warn: pending > 0,
      label: `Database (${driver.dialect})`,
      detail: `connected (${appliedCount}/${migrations.length} migrations applied${pending > 0 ? `, ${pending} pending` : ''})`,
    });
  } catch (err) {
    checks.push({
      ok: false,
      label: `Database (${driver.dialect})`,
      detail: err instanceof Error ? err.message : String(err),
    });
  } finally {
    await driver.close();
  }

  let hasErrors = false;
  console.log('OpenGenerate Pre-Flight Doctor Report:\n');
  for (const c of checks) {
    const badge = !c.ok ? 'FAIL' : c.warn ? 'WARN' : 'OK  ';
    if (!c.ok) hasErrors = true;
    console.log(`  [${badge}] ${c.label}: ${c.detail}`);
  }
  if (hasErrors) {
    process.exitCode = 1;
  }
}

async function cmdStart(): Promise<void> {
  const config = loadConfig();
  const logger = createConsoleLogger(config.logLevel, { runtime: 'node' });

  if (!process.env.ENCRYPTION_KEY) {
    logger.warn('config.ephemeral_encryption_key', {
      hint: 'Set ENCRYPTION_KEY (generate with `opengenerate keygen`) before storing secrets.',
    });
  }

  const driver = openDriver(config.databaseUrl, config.sqlitePath);
  const mig = await migrate(driver, Math.floor(Date.now() / 1000));
  logger.info('db.ready', { dialect: driver.dialect, ...mig });

  const api = new HttpBotApi(config.botToken, config.telegramApiBase);
  const worker = new WorkerLoop(config.workerPollMs, logger);

  const app = createApp({
    db: driver,
    api,
    fetch: createNodeFetch({ allowPrivateHosts: config.allowPrivateSourceUrls }),
    secretBox: SecretBox.fromConfigString(config.encryptionKey),
    allowPrivateSourceUrls: config.allowPrivateSourceUrls,
    logger,
    kicker: config.workerEnabled ? worker : undefined,
    superAdminIds: config.superAdminIds,
  });
  worker.attach(app);

  const me = await api.call('getMe');
  logger.info('bot.authenticated', { id: me.id, username: me.username, mode: config.runMode });
  await app.registerBotCommands();

  const http = await startHttpServer({
    host: config.host,
    port: config.port,
    webhookPath: config.webhookPath,
    webhookSecret: config.webhookSecret,
    enableWebhook: config.runMode === 'webhook',
    pingDb: () => driver.ping(),
    app,
    logger,
  });

  let poller: PollingLoop | null = null;
  if (config.runMode === 'webhook') {
    const fullUrl = `${config.webhookUrl!.replace(/\/+$/, '')}${config.webhookPath}`;
    await api.call('setWebhook', {
      url: fullUrl,
      secret_token: config.webhookSecret,
      allowed_updates: [
        'message',
        'callback_query',
        'pre_checkout_query',
        'my_chat_member',
        'chat_member',
      ],
    });
    logger.info('webhook.registered', { url: fullUrl });
  } else {
    poller = new PollingLoop(api, app, logger);
    poller.start();
    logger.info('polling.started');
  }

  if (config.workerEnabled) {
    worker.start();
    logger.info('worker.started', { pollMs: config.workerPollMs });
  }

  const shutdown = async (signal: string) => {
    logger.info('shutdown.start', { signal });
    await Promise.allSettled([poller?.stop(), worker.stop(), http.close()]);
    await driver.close();
    logger.info('shutdown.complete');
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

function printHelp(): void {
  console.log(`OpenGenerate CLI

Usage: cli <command> [options]

Commands:
  start                                   Start bot, HTTP health/webhook server & job worker
  migrate                                 Apply pending SQL migrations (SQLite or PostgreSQL)
  keygen                                  Generate a 256-bit base64url ENCRYPTION_KEY
  doctor                                  Run pre-flight environment, security & DB readiness checks
  backup [path] [--portable]              Online SQLite backup (VACUUM INTO) or portable JSON snapshot
  restore <backup.db>                     Integrity-checked SQLite restore (saves pre-restore copy)
  export [path] [--redact-secrets]        Export SHA-256 verified portable JSON snapshot (SQLite/PG)
  import <path> [--replace]               Verify SHA-256 & import portable JSON snapshot (SQLite/PG)
  help                                    Show this help message`);
}

async function main(): Promise<void> {
  const [cmd = 'start', ...rest] = process.argv.slice(2);
  switch (cmd) {
    case 'start':
      await cmdStart();
      break;
    case 'migrate':
      await cmdMigrate();
      break;
    case 'keygen':
      await cmdKeygen();
      break;
    case 'backup':
      await cmdBackup(rest);
      break;
    case 'restore':
      await cmdRestore(rest);
      break;
    case 'export':
      await cmdExport(rest);
      break;
    case 'import':
      await cmdImport(rest);
      break;
    case 'doctor':
      await cmdDoctor();
      break;
    case 'help':
    case '--help':
    case '-h':
      printHelp();
      break;
    default:
      console.error(`Unknown command: ${cmd}\n`);
      printHelp();
      process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exit(1);
});
