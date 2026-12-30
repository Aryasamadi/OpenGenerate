import { type LogLevel, SecretBox } from '@opengenerate/core';
import { z } from 'zod';

const EnvSchema = z.object({
  BOT_TOKEN: z.string().min(10, 'BOT_TOKEN is required'),
  DATABASE_URL: z.string().optional(),
  SQLITE_PATH: z.string().default('./data/opengenerate.db'),
  SUPER_ADMIN_IDS: z.string().default(''),
  ENCRYPTION_KEY: z.string().optional(),
  RUN_MODE: z.enum(['polling', 'webhook']).default('polling'),
  WEBHOOK_URL: z.string().url().optional(),
  WEBHOOK_SECRET: z.string().min(16).optional(),
  WEBHOOK_PATH: z.string().default('/webhook'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  TELEGRAM_API_BASE: z.string().url().default('https://api.telegram.org'),
  WORKER_POLL_MS: z.coerce.number().int().min(200).max(60000).default(2000),
  WORKER_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v !== 'false' && v !== '0'),
  ALLOW_PRIVATE_SOURCE_URLS: z
    .string()
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
});

export interface NodeConfig {
  botToken: string;
  databaseUrl?: string;
  sqlitePath: string;
  superAdminIds: number[];
  encryptionKey: string;
  runMode: 'polling' | 'webhook';
  webhookUrl?: string;
  webhookSecret?: string;
  webhookPath: string;
  host: string;
  port: number;
  logLevel: LogLevel;
  telegramApiBase: string;
  workerPollMs: number;
  workerEnabled: boolean;
  allowPrivateSourceUrls: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): NodeConfig {
  const parsed = EnvSchema.parse(env);

  if (parsed.RUN_MODE === 'webhook') {
    if (!parsed.WEBHOOK_URL) {
      throw new Error('WEBHOOK_URL is required when RUN_MODE=webhook');
    }
    if (!parsed.WEBHOOK_SECRET) {
      throw new Error('WEBHOOK_SECRET (>= 16 chars) is required when RUN_MODE=webhook');
    }
  }

  const superAdminIds = parsed.SUPER_ADMIN_IDS.split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const id = Number(s);
      if (!Number.isSafeInteger(id) || id <= 0) {
        throw new Error(`Invalid Telegram user ID in SUPER_ADMIN_IDS: "${s}"`);
      }
      return id;
    });

  // Validate ENCRYPTION_KEY if provided; generate an ephemeral dev key only if unset.
  const encryptionKey = parsed.ENCRYPTION_KEY?.trim() || SecretBox.generateKeyBase64();
  SecretBox.fromConfigString(encryptionKey); // throws if malformed

  return {
    botToken: parsed.BOT_TOKEN,
    databaseUrl: parsed.DATABASE_URL || undefined,
    sqlitePath: parsed.SQLITE_PATH,
    superAdminIds,
    encryptionKey,
    runMode: parsed.RUN_MODE,
    webhookUrl: parsed.WEBHOOK_URL,
    webhookSecret: parsed.WEBHOOK_SECRET,
    webhookPath: parsed.WEBHOOK_PATH.startsWith('/')
      ? parsed.WEBHOOK_PATH
      : `/${parsed.WEBHOOK_PATH}`,
    host: parsed.HOST,
    port: parsed.PORT,
    logLevel: parsed.LOG_LEVEL,
    telegramApiBase: parsed.TELEGRAM_API_BASE.replace(/\/+$/, ''),
    workerPollMs: parsed.WORKER_POLL_MS,
    workerEnabled: parsed.WORKER_ENABLED,
    allowPrivateSourceUrls: parsed.ALLOW_PRIVATE_SOURCE_URLS,
  };
}
