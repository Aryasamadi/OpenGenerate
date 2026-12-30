import type { Logger, LogLevel } from './ports.js';

const LEVELS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

const SENSITIVE_KEY =
  /token|secret|password|passwd|api[_-]?key|authorization|cookie|private[_-]?key/i;

/** Recursively redact sensitive keys so credentials never appear in logs. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    // Also redact Telegram bot tokens embedded inside strings or URLs (/bot123456:AAH...).
    return value.replace(/(bot)?\d{6,15}:[A-Za-z0-9_-]{25,}/g, '$1[REDACTED_TOKEN]');
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY.test(k) ? '[REDACTED]' : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

export function createConsoleLogger(
  minLevel: LogLevel = 'info',
  baseFields: Record<string, unknown> = {},
): Logger {
  const threshold = LEVELS[minLevel];

  const write = (level: LogLevel, msg: string, fields?: Record<string, unknown>) => {
    if (LEVELS[level] < threshold) return;
    const payload = redact({
      level,
      msg,
      ts: Math.floor(Date.now() / 1000),
      ...baseFields,
      ...fields,
    });
    const line = JSON.stringify(payload);
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
  };

  return {
    debug: (m, f) => write('debug', m, f),
    info: (m, f) => write('info', m, f),
    warn: (m, f) => write('warn', m, f),
    error: (m, f) => write('error', m, f),
    child: (extra) => createConsoleLogger(minLevel, { ...baseFields, ...extra }),
  };
}
