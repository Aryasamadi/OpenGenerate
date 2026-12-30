import { escapeHtml } from '../telegram/html.js';
import { en, type MessageCatalog, type MessageKey } from './en.js';
import { fa } from './fa.js';

export type Locale = 'en' | 'fa';

const CATALOGS: Record<Locale, MessageCatalog> = { en, fa };

export const SUPPORTED_LOCALES: readonly Locale[] = ['en', 'fa'];
export const ALL_MESSAGE_KEYS: readonly MessageKey[] = Object.keys(en) as MessageKey[];
const MESSAGE_KEY_SET = new Set<string>(ALL_MESSAGE_KEYS);

export function isSupportedLocale(value: string | null | undefined): value is Locale {
  return value === 'en' || value === 'fa';
}

export function isMessageKey(key: string): key is MessageKey {
  return MESSAGE_KEY_SET.has(key);
}

export function getDefaultTemplate(locale: Locale, key: MessageKey): string {
  return CATALOGS[locale][key] ?? CATALOGS.en[key];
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

export type TranslateVars = Record<string, string | number>;
export type Translator = (
  key: MessageKey,
  vars?: TranslateVars,
  rawKeys?: readonly string[],
) => string;

/**
 * Look up a localized string (with optional DB overrides) and substitute `{var}` placeholders.
 * Values are HTML-escaped by default unless explicitly listed in `rawKeys` (for trusted HTML fragments).
 */
export function t(
  locale: Locale,
  key: MessageKey,
  vars: TranslateVars = {},
  overrides?: Readonly<Record<string, string>>,
  rawKeys?: readonly string[],
): string {
  const template = overrides?.[key] ?? CATALOGS[locale][key] ?? CATALOGS.en[key];
  const rawSet = rawKeys && rawKeys.length > 0 ? new Set(rawKeys) : null;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, name: string) => {
    const val = vars[name];
    if (val === undefined) return `{${name}}`;
    const str = String(val);
    return rawSet?.has(name) ? str : escapeHtml(str);
  });
}

export function createTranslator(
  locale: Locale,
  overrides?: Readonly<Record<string, string>>,
): Translator {
  return (key, vars, rawKeys) => t(locale, key, vars, overrides, rawKeys);
}

export { type HtmlValidationResult, validateTelegramHtml } from './html-validator.js';
export type { MessageKey };
