import {
  createApp,
  createConsoleLogger,
  type MigratableDriver,
  migrate,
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

async function cmdKeygen(): Promise<void> {
  console.log(SecretBox.generateKeyBase64());
}

async function cmdMigrate(): Promise<void> {
  const logger = createConsoleLogger((process.env.LOG_LEVEL as 'info') ?? 'info');
  const driver = openDriver(
    process.env.DATABASE_URL,
    process.env.SQLITE_PATH ?? './data/opengenerate.db',
  );
  try {
    const res = await migrate(driver, Math.floor(Date.now() / 1000));
    logger.info('db.migrated', { dialect: driver.dialect, ...res });
  } finally {
    await driver.close();
  }
}

async function cmdBackup(dest?: string): Promise<void> {
  if (process.env.DATABASE_URL) {
    console.error('For PostgreSQL backups, use pg_dump "$DATABASE_URL" > backup.sql');
    process.exitCode = 1;
    return;
  }
  const sqlitePath = process.env.SQLITE_PATH ?? './data/opengenerate.db';
  const out = dest ?? `./data/backup-${Math.floor(Date.now() / 1000)}.db`;
  const driver = new SqliteDriver(sqlitePath);
  try {
    await driver.backupTo(out);
    console.log(`Backup written to ${out}`);
  } finally {
    await driver.close();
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
    secretBox: SecretBox.fromBase64Key(config.encryptionKey),
    allowPrivateSourceUrls: config.allowPrivateSourceUrls,
    logger,
    kicker: config.workerEnabled ? worker : undefined,
    superAdminIds: config.superAdminIds,
  });
  worker.attach(app);

  const me = await api.call('getMe');
  logger.info('bot.authenticated', { id: me.id, username: me.username, mode: config.runMode });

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

async function main(): Promise<void> {
  const [cmd = 'start', arg] = process.argv.slice(2);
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
      await cmdBackup(arg);
      break;
    default:
      console.error(`Unknown command: ${cmd}\nUsage: cli [start|migrate|keygen|backup [path]]`);
      process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exit(1);
});
