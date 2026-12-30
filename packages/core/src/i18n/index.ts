import { escapeHtml } from '../telegram/html.js';
import { en, type MessageCatalog, type MessageKey } from './en.js';
import { fa } from './fa.js';

export type Locale = 'en' | 'fa';

const CATALOGS: Record<Locale, MessageCatalog> = { en, fa };

export const SUPPORTED_LOCALES: readonly Locale[] = ['en', 'fa'];

export function isSupportedLocale(value: string | null | undefined): value is Locale {
  return value === 'en' || value === 'fa';
}

export function resolveLocale(
  preferred: string | null | undefined,
  telegramLang?: string | null,
): Locale {
  if (isSupportedLocale(preferred)) return preferred;
  const tg = telegramLang?.toLowerCase().slice(0, 2);
  if (isSupportedLocale(tg)) return tg;
  return 'en';
}

/**
 * Look up a localized string and substitute `{var}` placeholders.
 * Values are HTML-escaped by default because catalogs contain trusted Telegram HTML tags.
 */
export function t(
  locale: Locale,
  key: MessageKey,
  vars: Record<string, string | number> = {},
): string {
  const template = CATALOGS[locale][key] ?? CATALOGS.en[key];
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, name: string) => {
    const val = vars[name];
    return val === undefined ? `{${name}}` : escapeHtml(String(val));
  });
}

export type { MessageKey };
