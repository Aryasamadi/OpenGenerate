import { isSupportedLocale, type Locale } from '../i18n/index.js';
import type { KvStore, Logger } from '../ports.js';
import type {
  LocaleScope,
  MandatoryChannel,
  MandatoryChannelRepository,
} from '../storage/phase1-repositories.js';
import type {
  AuditRepository,
  PageResult,
  SettingsRepository,
  User,
} from '../storage/repositories.js';
import { type BotApi, TelegramApiError } from '../telegram/api.js';
import { DomainError } from './errors.js';
import type { UserManagementService } from './user-management.js';

const MEMBERSHIP_CACHE_TTL_SECONDS = 300;
const VERSION_SETTING_KEY = 'mandatory_channels_version';
const VALID_CHAT_ID = /^(?:-\d{5,20}|@[A-Za-z][A-Za-z0-9_]{3,31})$/;
const VALID_INVITE_URL = /^(?:https?:\/\/(?:t\.me|telegram\.me)\/\S+|tg:\/\/\S+)$/i;

export interface AddMandatoryChannelInput {
  chatId: string;
  title?: string;
  inviteUrl?: string;
  localeScope: LocaleScope;
  /** When true, call Telegram `getChat` to verify bot visibility and infer missing title/link. */
  verifyWithTelegram?: boolean;
}

export interface MembershipCheckResult {
  ok: boolean;
  missing: MandatoryChannel[];
}

export class MandatoryChannelService {
  constructor(
    private readonly channels: MandatoryChannelRepository,
    private readonly settings: SettingsRepository,
    private readonly kv: KvStore,
    private readonly api: BotApi,
    private readonly audit: AuditRepository,
    private readonly logger: Logger,
    private readonly userMgmt: UserManagementService,
  ) {}

  async listChannels(
    actorId: number,
    page = 1,
    pageSize = 6,
  ): Promise<PageResult<MandatoryChannel>> {
    await this.userMgmt.assertSuperAdmin(actorId);
    return this.channels.listAll(page, pageSize);
  }

  async getChannel(actorId: number, id: number): Promise<MandatoryChannel> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const ch = await this.channels.getById(id);
    if (!ch) throw new DomainError('NOT_FOUND', `Mandatory channel #${id} not found.`);
    return ch;
  }

  async addChannel(actorId: number, input: AddMandatoryChannelInput): Promise<MandatoryChannel> {
    await this.userMgmt.assertSuperAdmin(actorId);

    let chatId = input.chatId.trim();
    if (!VALID_CHAT_ID.test(chatId)) {
      throw new DomainError(
        'VALIDATION',
        'Chat ID must be a public @username or numeric channel ID (e.g. -1001234567890).',
      );
    }

    if (input.localeScope !== 'all' && !isSupportedLocale(input.localeScope)) {
      throw new DomainError('VALIDATION', `Invalid locale scope: ${input.localeScope}`);
    }

    let title = input.title?.trim() ?? '';
    let inviteUrl = input.inviteUrl?.trim() ?? '';

    if (input.verifyWithTelegram) {
      try {
        const chat = await this.api.call('getChat', { chat_id: chatId });
        if ('id' in chat && typeof chat.id === 'number') {
          chatId = String(chat.id);
        }
        if (!title && 'title' in chat && typeof chat.title === 'string') {
          title = chat.title;
        }
        if (!inviteUrl) {
          if ('username' in chat && typeof chat.username === 'string' && chat.username) {
            inviteUrl = `https://t.me/${chat.username}`;
          } else if ('invite_link' in chat && typeof chat.invite_link === 'string') {
            inviteUrl = chat.invite_link;
          }
        }
      } catch (err) {
        const msg = err instanceof TelegramApiError ? err.description : String(err);
        throw new DomainError(
          'VALIDATION',
          `Bot cannot access channel ${chatId}: ${msg}. Make sure the bot is an administrator in the channel.`,
        );
      }
    }

    if (!inviteUrl && chatId.startsWith('@')) {
      inviteUrl = `https://t.me/${chatId.slice(1)}`;
    }
    if (!title) title = chatId;

    if (title.length > 64) title = title.slice(0, 64);
    if (!VALID_INVITE_URL.test(inviteUrl)) {
      throw new DomainError('VALIDATION', 'Invite link must be a valid https://t.me/... URL.');
    }

    const saved = await this.channels.upsert({
      chatId,
      title,
      inviteUrl,
      localeScope: input.localeScope,
      createdBy: actorId,
    });
    await this.bumpVersion(actorId);
    await this.audit.record({
      actorId,
      action: 'mandatory_channel.upserted',
      targetType: 'mandatory_channel',
      targetId: String(saved.id),
      details: { chatId: saved.chatId, localeScope: saved.localeScope },
    });
    return saved;
  }

  async setActive(actorId: number, id: number, active: boolean): Promise<MandatoryChannel> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const ok = await this.channels.setActive(id, active);
    if (!ok) throw new DomainError('NOT_FOUND', `Mandatory channel #${id} not found.`);
    await this.bumpVersion(actorId);
    await this.audit.record({
      actorId,
      action: active ? 'mandatory_channel.enabled' : 'mandatory_channel.disabled',
      targetType: 'mandatory_channel',
      targetId: String(id),
    });
    return (await this.channels.getById(id))!;
  }

  async removeChannel(actorId: number, id: number): Promise<void> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const existing = await this.channels.getById(id);
    if (!existing) throw new DomainError('NOT_FOUND', `Mandatory channel #${id} not found.`);
    await this.channels.delete(id);
    await this.bumpVersion(actorId);
    await this.audit.record({
      actorId,
      action: 'mandatory_channel.deleted',
      targetType: 'mandatory_channel',
      targetId: String(id),
      details: { chatId: existing.chatId, localeScope: existing.localeScope },
    });
  }

  async countActive(): Promise<number> {
    return this.channels.countActive();
  }

  /**
   * Check whether a user satisfies all active mandatory channel memberships for their locale.
   * Super admins always bypass the gate so they cannot lock themselves out.
   */
  async checkMembership(
    user: User,
    locale: Locale,
    opts: { bypassCache?: boolean } = {},
  ): Promise<MembershipCheckResult> {
    if (user.role === 'super_admin') return { ok: true, missing: [] };

    const required = await this.channels.listActiveForLocale(locale);
    if (required.length === 0) return { ok: true, missing: [] };

    const version = await this.getVersion();
    const cacheKey = `mship:${user.id}:${locale}:v${version}`;
    if (!opts.bypassCache) {
      const cached = await this.kv.get<boolean>(cacheKey);
      if (cached === true) return { ok: true, missing: [] };
    }

    const missing: MandatoryChannel[] = [];
    for (const ch of required) {
      try {
        const member = await this.api.call('getChatMember', {
          chat_id: ch.chatId,
          user_id: user.id,
        });
        const isMember =
          member.status === 'creator' ||
          member.status === 'administrator' ||
          member.status === 'member' ||
          (member.status === 'restricted' && 'is_member' in member && member.is_member === true);
        if (!isMember) missing.push(ch);
      } catch (err) {
        // Fail-open on misconfigured/unreachable channels so a revoked channel does not brick the entire bot.
        this.logger.warn('mandatory_channel.check_failed', {
          channelId: ch.id,
          chatId: ch.chatId,
          userId: user.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (missing.length === 0) {
      await this.kv.set(cacheKey, true, MEMBERSHIP_CACHE_TTL_SECONDS);
    } else if (opts.bypassCache) {
      await this.kv.delete(cacheKey);
    }

    return { ok: missing.length === 0, missing };
  }

  private async getVersion(): Promise<number> {
    const val = await this.settings.get<{ v: number }>(VERSION_SETTING_KEY);
    return val?.v ?? 1;
  }

  private async bumpVersion(actorId: number): Promise<void> {
    const next = (await this.getVersion()) + 1;
    await this.settings.set(VERSION_SETTING_KEY, { v: next }, actorId);
  }
}
