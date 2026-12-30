import type { CallbackQuery, Message, User as TgUser } from '@grammyjs/types';
import { isSupportedLocale, type Locale, resolveLocale, t } from '../i18n/index.js';
import type { JobQueue } from '../jobs/queue.js';
import type { Logger } from '../ports.js';
import type { AuditRepository, User, UserRepository } from '../storage/repositories.js';
import type { BotApi } from '../telegram/api.js';
import { escapeHtml } from '../telegram/html.js';
import { inlineButton, PanelManager, type ScreenView } from './panel.js';

export interface BotContext {
  api: BotApi;
  users: UserRepository;
  audit: AuditRepository;
  jobs: JobQueue;
  logger: Logger;
  superAdminIds: ReadonlySet<number>;
}

export class BotRouter {
  private readonly panel: PanelManager;

  constructor(private readonly ctx: BotContext) {
    this.panel = new PanelManager(ctx.api, ctx.users, ctx.logger);
  }

  async handleMessage(message: Message): Promise<void> {
    // Phase 0 handles private chats; group/channel handlers (Q&A, membership) arrive in later phases.
    if (message.chat.type !== 'private' || !message.from || message.from.is_bot) return;

    const user = await this.syncUser(message.from);
    const locale = resolveLocale(user.locale, user.languageCode);

    if (user.isBanned) {
      await this.ctx.api.call('sendMessage', {
        chat_id: message.chat.id,
        text: t(locale, 'banned_notice', {
          reason: user.banReason ?? t(locale, 'banned_no_reason'),
        }),
        parse_mode: 'HTML',
      });
      return;
    }

    const text = (message.text ?? '').trim();
    const command = parseCommand(text);

    // First-time users complete language onboarding before seeing the main menu.
    if (user.locale === null) {
      await this.panel.render(user, message.chat.id, renderOnboarding(locale), { mode: 'fresh' });
      return;
    }

    switch (command) {
      case 'start':
      case 'menu':
        await this.panel.render(user, message.chat.id, renderHome(user, locale), { mode: 'fresh' });
        return;
      case 'help':
        await this.panel.render(user, message.chat.id, renderHelp(locale), { mode: 'fresh' });
        return;
      case 'admin':
        if (user.role !== 'super_admin') {
          await this.panel.render(user, message.chat.id, renderHome(user, locale), {
            mode: 'fresh',
          });
          return;
        }
        await this.panel.render(user, message.chat.id, await this.renderAdmin(locale), {
          mode: 'fresh',
        });
        return;
      default:
        // Avoid flooding on arbitrary text: show/edit existing panel cleanly.
        await this.panel.render(user, message.chat.id, renderHome(user, locale), { mode: 'edit' });
    }
  }

  async handleCallbackQuery(query: CallbackQuery): Promise<void> {
    if (!query.from || query.from.is_bot) return;
    const chatId = query.message?.chat.id ?? query.from.id;
    const messageId = query.message?.message_id;

    const user = await this.syncUser(query.from);
    let locale = resolveLocale(user.locale, user.languageCode);

    if (user.isBanned) {
      await this.answerCallback(query.id, t(locale, 'banned_no_reason'), true);
      return;
    }

    const data = query.data ?? '';
    const [route, arg] = data.split(':');

    // Onboarding / language selection is always permitted.
    if (route === 'lang' && isSupportedLocale(arg)) {
      await this.ctx.users.setLocale(user.id, arg);
      locale = arg;
      const updatedUser: User = { ...user, locale };
      await this.ctx.audit.record({
        actorId: user.id,
        action: 'user.set_locale',
        targetType: 'user',
        targetId: String(user.id),
        details: { locale },
      });
      await this.answerCallback(query.id, t(locale, 'lang_saved'));
      await this.panel.render(updatedUser, chatId, renderHome(updatedUser, locale), {
        mode: 'edit',
        callbackMessageId: messageId,
      });
      return;
    }

    if (user.locale === null) {
      await this.answerCallback(query.id);
      await this.panel.render(user, chatId, renderOnboarding(locale), {
        mode: 'edit',
        callbackMessageId: messageId,
      });
      return;
    }

    let view: ScreenView | null = null;
    let toast: string | undefined;
    let alert = false;

    switch (route) {
      case 'home':
        view = renderHome(user, locale);
        break;
      case 'account':
        view = renderAccount(user, locale);
        break;
      case 'settings':
        view = renderSettings(locale);
        break;
      case 'help':
        view = renderHelp(locale);
        break;
      case 'channels':
        view = renderNotice(t(locale, 'coming_soon_channels'), locale);
        break;
      case 'sub':
        view = renderNotice(t(locale, 'coming_soon_subscription'), locale);
        break;
      case 'admin': {
        if (user.role !== 'super_admin') {
          toast = t(locale, 'admin_denied');
          alert = true;
          view = renderHome(user, locale);
          break;
        }
        if (arg === 'audit') {
          view = await this.renderAdminAudit(locale);
        } else if (arg === 'ping') {
          const jobId = await this.ctx.jobs.enqueue(
            'system.ping',
            { requestedBy: user.id },
            { priority: 10 },
          );
          await this.ctx.audit.record({
            actorId: user.id,
            action: 'admin.enqueue_ping',
            targetType: 'job',
            targetId: jobId === null ? null : String(jobId),
          });
          toast = t(locale, 'admin_test_job_enqueued', { id: jobId ?? 0 });
          view = await this.renderAdmin(locale);
        } else {
          view = await this.renderAdmin(locale);
        }
        break;
      }
      default:
        toast = t(locale, 'unknown_action');
        view = renderHome(user, locale);
    }

    await this.answerCallback(query.id, toast, alert);
    if (view) {
      await this.panel.render(user, chatId, view, {
        mode: 'edit',
        callbackMessageId: messageId,
      });
    }
  }

  private async syncUser(from: TgUser): Promise<User> {
    return this.ctx.users.upsertFromTelegram({
      id: from.id,
      username: from.username ?? null,
      firstName: from.first_name,
      lastName: from.last_name ?? null,
      languageCode: from.language_code ?? null,
      isBootstrapSuperAdmin: this.ctx.superAdminIds.has(from.id),
    });
  }

  private async answerCallback(id: string, text?: string, showAlert = false): Promise<void> {
    try {
      await this.ctx.api.call('answerCallbackQuery', {
        callback_query_id: id,
        text,
        show_alert: showAlert || undefined,
      });
    } catch (err) {
      this.ctx.logger.debug('callback.answer_failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async renderAdmin(locale: Locale): Promise<ScreenView> {
    const [users, jobs] = await Promise.all([this.ctx.users.count(), this.ctx.jobs.stats()]);
    return {
      text: `${t(locale, 'admin_title')}\n\n${t(locale, 'admin_body', {
        usersTotal: users.total,
        usersAdmins: users.admins,
        usersBanned: users.banned,
        jobsQueued: jobs.queued,
        jobsRunning: jobs.running,
        jobsDone: jobs.done,
        jobsDead: jobs.dead,
      })}`,
      keyboard: [
        [
          inlineButton(t(locale, 'btn_refresh'), 'admin:home'),
          inlineButton(t(locale, 'btn_admin_test_job'), 'admin:ping'),
        ],
        [inlineButton(t(locale, 'btn_admin_audit'), 'admin:audit')],
        [inlineButton(t(locale, 'btn_back_home'), 'home')],
      ],
    };
  }

  private async renderAdminAudit(locale: Locale): Promise<ScreenView> {
    const entries = await this.ctx.audit.recent(10);
    const body =
      entries.length === 0
        ? t(locale, 'admin_audit_empty')
        : entries
            .map((e) => {
              const actor = e.actorId === null ? 'system' : String(e.actorId);
              const target = e.targetType ? ` → ${e.targetType}:${e.targetId ?? ''}` : '';
              return `• <code>#${e.id}</code> <b>${escapeHtml(e.action)}</b> (${escapeHtml(actor)}${escapeHtml(target)})`;
            })
            .join('\n');
    return {
      text: `${t(locale, 'admin_audit_title')}\n\n${body}`,
      keyboard: [
        [
          inlineButton(t(locale, 'btn_refresh'), 'admin:audit'),
          inlineButton(t(locale, 'btn_admin'), 'admin:home'),
        ],
        [inlineButton(t(locale, 'btn_back_home'), 'home')],
      ],
    };
  }
}

function parseCommand(text: string): string | null {
  if (!text.startsWith('/')) return null;
  const first = text.slice(1).split(/\s+/)[0] ?? '';
  const cmd = first.split('@')[0]?.toLowerCase() ?? '';
  return cmd || null;
}

function renderOnboarding(locale: Locale): ScreenView {
  return {
    text: `${t(locale, 'onboarding_title')}\n\n${t(locale, 'onboarding_body')}`,
    keyboard: [
      [
        inlineButton(t('en', 'lang_name_en'), 'lang:en'),
        inlineButton(t('fa', 'lang_name_fa'), 'lang:fa'),
      ],
    ],
  };
}

function renderHome(user: User, locale: Locale): ScreenView {
  const roleLine =
    user.role === 'super_admin' ? t(locale, 'home_role_admin') : t(locale, 'home_role_user');
  const rows = [
    [
      inlineButton(t(locale, 'btn_channels'), 'channels'),
      inlineButton(t(locale, 'btn_subscription'), 'sub'),
    ],
    [
      inlineButton(t(locale, 'btn_account'), 'account'),
      inlineButton(t(locale, 'btn_settings'), 'settings'),
    ],
    [inlineButton(t(locale, 'btn_help'), 'help')],
  ];
  if (user.role === 'super_admin') {
    rows.push([inlineButton(t(locale, 'btn_admin'), 'admin:home')]);
  }
  return {
    text:
      `${t(locale, 'home_title')}\n\n` +
      `${t(locale, 'home_greeting', { name: user.firstName || 'friend' })}\n` +
      `${t(locale, 'home_subtitle')}\n\n` +
      `${roleLine}`,
    keyboard: rows,
  };
}

function renderAccount(user: User, locale: Locale): ScreenView {
  const roleLabel =
    user.role === 'super_admin' ? t(locale, 'role_super_admin') : t(locale, 'role_user');
  const localeLabel = locale === 'fa' ? t('fa', 'lang_name_fa') : t('en', 'lang_name_en');
  return {
    text: `${t(locale, 'account_title')}\n\n${t(locale, 'account_body', {
      id: user.id,
      role: roleLabel,
      locale: localeLabel,
    })}`,
    keyboard: [
      [inlineButton(t(locale, 'btn_settings'), 'settings')],
      [inlineButton(t(locale, 'btn_back_home'), 'home')],
    ],
  };
}

function renderSettings(locale: Locale): ScreenView {
  const localeLabel = locale === 'fa' ? t('fa', 'lang_name_fa') : t('en', 'lang_name_en');
  return {
    text: `${t(locale, 'settings_title')}\n\n${t(locale, 'settings_body', { locale: localeLabel })}`,
    keyboard: [
      [
        inlineButton(t('en', 'lang_name_en'), 'lang:en'),
        inlineButton(t('fa', 'lang_name_fa'), 'lang:fa'),
      ],
      [inlineButton(t(locale, 'btn_back_home'), 'home')],
    ],
  };
}

function renderHelp(locale: Locale): ScreenView {
  return {
    text: `${t(locale, 'help_title')}\n\n${t(locale, 'help_body')}`,
    keyboard: [[inlineButton(t(locale, 'btn_back_home'), 'home')]],
  };
}

function renderNotice(text: string, locale: Locale): ScreenView {
  return {
    text,
    keyboard: [[inlineButton(t(locale, 'btn_back_home'), 'home')]],
  };
}
