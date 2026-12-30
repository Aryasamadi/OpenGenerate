import { validateTelegramHtml } from '../i18n/html-validator.js';
import {
  ALL_MESSAGE_KEYS,
  getDefaultTemplate,
  isMessageKey,
  isSupportedLocale,
  type Locale,
  type MessageKey,
} from '../i18n/index.js';
import type { UiTextOverrideRepository } from '../storage/phase1-repositories.js';
import { type AuditRepository, normalizePage, type PageResult } from '../storage/repositories.js';
import { DomainError } from './errors.js';
import type { UserManagementService } from './user-management.js';

export interface UiTextEntry {
  key: MessageKey;
  locale: Locale;
  defaultValue: string;
  overrideValue: string | null;
  effectiveValue: string;
  placeholders: string[];
}

export function extractPlaceholders(template: string): string[] {
  const found = new Set<string>();
  for (const m of template.matchAll(/\{([a-zA-Z0-9_]+)\}/g)) {
    if (m[1]) found.add(m[1]);
  }
  return [...found];
}

export class UiTextService {
  constructor(
    private readonly overrides: UiTextOverrideRepository,
    private readonly audit: AuditRepository,
    private readonly userMgmt: UserManagementService,
  ) {}

  async getOverridesMap(locale: Locale): Promise<Record<string, string>> {
    return this.overrides.getLocaleMap(locale);
  }

  async listKeys(
    actorId: number,
    locale: Locale,
    filter: 'all' | 'custom' = 'all',
    page = 1,
    pageSize = 8,
  ): Promise<PageResult<UiTextEntry>> {
    await this.userMgmt.assertSuperAdmin(actorId);
    if (!isSupportedLocale(locale)) {
      throw new DomainError('VALIDATION', `Unsupported locale: ${locale}`);
    }
    const map = await this.overrides.getLocaleMap(locale);
    const allEntries: UiTextEntry[] = ALL_MESSAGE_KEYS.map((key) => {
      const def = getDefaultTemplate(locale, key);
      const ov = map[key] ?? null;
      return {
        key,
        locale,
        defaultValue: def,
        overrideValue: ov,
        effectiveValue: ov ?? def,
        placeholders: extractPlaceholders(def),
      };
    });
    const filtered =
      filter === 'custom' ? allEntries.filter((e) => e.overrideValue !== null) : allEntries;
    const norm = normalizePage(page, filtered.length, pageSize);
    return {
      items: filtered.slice(norm.offset, norm.offset + pageSize),
      total: filtered.length,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  async getKeyDetail(actorId: number, locale: Locale, key: string): Promise<UiTextEntry> {
    await this.userMgmt.assertSuperAdmin(actorId);
    if (!isSupportedLocale(locale)) {
      throw new DomainError('VALIDATION', `Unsupported locale: ${locale}`);
    }
    if (!isMessageKey(key)) {
      throw new DomainError('NOT_FOUND', `Unknown UI text key: ${key}`);
    }
    const def = getDefaultTemplate(locale, key);
    const existing = await this.overrides.get(locale, key);
    return {
      key,
      locale,
      defaultValue: def,
      overrideValue: existing?.value ?? null,
      effectiveValue: existing?.value ?? def,
      placeholders: extractPlaceholders(def),
    };
  }

  async setOverride(
    actorId: number,
    locale: Locale,
    key: string,
    rawValue: string,
  ): Promise<UiTextEntry> {
    await this.userMgmt.assertSuperAdmin(actorId);
    if (!isSupportedLocale(locale)) {
      throw new DomainError('VALIDATION', `Unsupported locale: ${locale}`);
    }
    if (!isMessageKey(key)) {
      throw new DomainError('NOT_FOUND', `Unknown UI text key: ${key}`);
    }
    const value = rawValue.trim();
    const check = validateTelegramHtml(value);
    if (!check.valid) {
      throw new DomainError('VALIDATION', check.error ?? 'Invalid Telegram HTML.');
    }

    await this.overrides.set(locale, key, value, actorId);
    await this.audit.record({
      actorId,
      action: 'ui_text.updated',
      targetType: 'ui_text',
      targetId: `${locale}:${key}`,
      details: { length: value.length },
    });
    return this.getKeyDetail(actorId, locale, key);
  }

  async resetOverride(actorId: number, locale: Locale, key: string): Promise<UiTextEntry> {
    await this.userMgmt.assertSuperAdmin(actorId);
    if (!isSupportedLocale(locale)) {
      throw new DomainError('VALIDATION', `Unsupported locale: ${locale}`);
    }
    if (!isMessageKey(key)) {
      throw new DomainError('NOT_FOUND', `Unknown UI text key: ${key}`);
    }
    const removed = await this.overrides.delete(locale, key);
    if (removed) {
      await this.audit.record({
        actorId,
        action: 'ui_text.reset',
        targetType: 'ui_text',
        targetId: `${locale}:${key}`,
      });
    }
    return this.getKeyDetail(actorId, locale, key);
  }

  async countOverrides(): Promise<number> {
    return this.overrides.countAll();
  }
}
