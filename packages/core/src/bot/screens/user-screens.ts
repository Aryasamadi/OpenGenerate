import type { InlineKeyboardButton } from '@grammyjs/types';
import { type Locale, t as staticT, type Translator } from '../../i18n/index.js';
import type {
  MandatoryChannel,
  SupportMessage,
  SupportTicket,
  TicketStatus,
} from '../../storage/phase1-repositories.js';
import type { PageResult, User, UserRole } from '../../storage/repositories.js';
import { escapeHtml } from '../../telegram/html.js';
import { inlineButton, paginationRow, type ScreenView, urlButton } from '../panel.js';

export function formatRole(tr: Translator, role: UserRole): string {
  switch (role) {
    case 'super_admin':
      return tr('role_super_admin');
    case 'channel_admin':
      return tr('role_channel_admin');
    default:
      return tr('role_user');
  }
}

export function formatTicketStatus(tr: Translator, status: TicketStatus): string {
  switch (status) {
    case 'open':
      return tr('support_status_open');
    case 'answered':
      return tr('support_status_answered');
    case 'closed':
      return tr('support_status_closed');
  }
}

export function renderOnboarding(tr: Translator): ScreenView {
  return {
    text: `${tr('onboarding_title')}\n\n${tr('onboarding_body')}`,
    keyboard: [
      [
        inlineButton(staticT('en', 'lang_name_en'), 'lang:en'),
        inlineButton(staticT('fa', 'lang_name_fa'), 'lang:fa'),
      ],
    ],
  };
}

/** Concise welcome screen for new users before panel initialization (Scenario B). */
export function renderWelcomeCreatePanel(user: User, tr: Translator): ScreenView {
  const rows: InlineKeyboardButton[][] = [[inlineButton(tr('btn_create_panel'), 'onb:create')]];
  if (user.role === 'super_admin') {
    rows.push([inlineButton(tr('btn_admin'), 'adm:home')]);
  }
  return {
    text: `${tr('welcome_panel_title')}\n\n${tr('welcome_panel_body', {
      name: user.firstName || 'friend',
    })}`,
    keyboard: rows,
  };
}

export function renderMandatoryGate(tr: Translator, missing: MandatoryChannel[]): ScreenView {
  const rows: InlineKeyboardButton[][] = missing.map((ch) => [
    urlButton(`📢 ${ch.title}`, ch.inviteUrl),
  ]);
  rows.push([inlineButton(tr('mship_btn_verify'), 'mship:check')]);
  return {
    text: `${tr('mship_gate_title')}\n\n${tr('mship_gate_body')}`,
    keyboard: rows,
  };
}

/**
 * Simplified main menu centered on one clear primary action: "کانال‌های من / My Channels".
 * Secondary operations remain accessible via slash commands (/subscribe, /profile, /lang, /support, /help, /create).
 */
export function renderHome(user: User, tr: Translator): ScreenView {
  const rows: InlineKeyboardButton[][] = [[inlineButton(tr('btn_channels'), 'channels')]];
  if (user.role === 'super_admin') {
    rows.push([inlineButton(tr('btn_admin'), 'adm:home')]);
  }
  return {
    text:
      `${tr('home_title')}\n\n` +
      `${tr('home_greeting', { name: user.firstName || 'friend' })}\n` +
      `${tr('home_subtitle')}\n\n` +
      `<i>${tr('home_commands_hint')}</i>`,
    keyboard: rows,
  };
}

export function renderAccount(user: User, locale: Locale, tr: Translator): ScreenView {
  const localeLabel =
    locale === 'fa' ? staticT('fa', 'lang_name_fa') : staticT('en', 'lang_name_en');
  return {
    text: `${tr('account_title')}\n\n${tr('account_body', {
      id: user.id,
      role: formatRole(tr, user.role),
      locale: localeLabel,
    })}`,
    keyboard: [
      [inlineButton(tr('btn_subscription'), 'sub'), inlineButton(tr('btn_settings'), 'settings')],
      [inlineButton(tr('btn_back_home'), 'home')],
    ],
  };
}

export function renderSettings(locale: Locale, tr: Translator): ScreenView {
  const localeLabel =
    locale === 'fa' ? staticT('fa', 'lang_name_fa') : staticT('en', 'lang_name_en');
  return {
    text: `${tr('settings_title')}\n\n${tr('settings_body', { locale: localeLabel })}`,
    keyboard: [
      [
        inlineButton(staticT('en', 'lang_name_en'), 'lang:en'),
        inlineButton(staticT('fa', 'lang_name_fa'), 'lang:fa'),
      ],
      [inlineButton(tr('btn_back_home'), 'home')],
    ],
  };
}

export function renderHelp(tr: Translator): ScreenView {
  return {
    text: `${tr('help_title')}\n\n${tr('help_body')}`,
    keyboard: [[inlineButton(tr('btn_back_home'), 'home')]],
  };
}

export function renderNotice(text: string, tr: Translator, backCb = 'home'): ScreenView {
  return {
    text,
    keyboard: [[inlineButton(backCb === 'home' ? tr('btn_back_home') : tr('btn_back'), backCb)]],
  };
}

/** Contextual upgrade screen shown ONLY when a user reaches a plan limit or feature gate. */
export function renderPlanLimitNotice(
  reasonText: string,
  tr: Translator,
  backCb = 'home',
): ScreenView {
  return {
    text: `${tr('plan_limit_reached_title')}\n\n${tr('plan_limit_reached_body', { reason: reasonText })}`,
    keyboard: [
      [inlineButton(tr('btn_view_plans'), 'bil:plans')],
      [inlineButton(backCb === 'home' ? tr('btn_back_home') : tr('btn_back'), backCb)],
    ],
  };
}

/** Article deep-link view with edit-in-place pagination and exact-post "Back to channel" button. */
export function renderArticlePage(opts: {
  token: string;
  pageText: string;
  page: number;
  totalPages: number;
  returnUrl: string | null;
  tr: Translator;
}): ScreenView {
  const rows: InlineKeyboardButton[][] = [];
  if (opts.totalPages > 1) {
    const nav = paginationRow(
      opts.page,
      opts.totalPages,
      (p) => `art:p:${opts.token}:${p}`,
      opts.tr('btn_prev'),
      opts.tr('btn_next'),
    );
    if (nav.length > 0) rows.push(nav);
  }
  if (opts.returnUrl) {
    rows.push([urlButton(opts.tr('btn_article_back_channel'), opts.returnUrl)]);
  }
  return {
    text: opts.pageText,
    keyboard: rows,
    disableWebPagePreview: true,
  };
}

// ---------------------------------------------------------------------------
// User Support Screens
// ---------------------------------------------------------------------------

export function renderUserSupportList(page: PageResult<SupportTicket>, tr: Translator): ScreenView {
  const rows: InlineKeyboardButton[][] = [[inlineButton(tr('support_btn_new'), 'sup:n')]];
  for (const ticket of page.items) {
    const icon = ticket.status === 'open' ? '🟢' : ticket.status === 'answered' ? '💬' : '🔒';
    const label = `${icon} #${ticket.id} · ${ticket.subject.slice(0, 32)}`;
    rows.push([inlineButton(label, `sup:v:${ticket.id}`)]);
  }
  const nav = paginationRow(
    page.page,
    page.totalPages,
    (p) => `sup:l:${p}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back_home'), 'home')]);

  const body = page.items.length === 0 ? tr('support_empty') : tr('support_body');
  return {
    text: `${tr('support_title')}\n\n${body}`,
    keyboard: rows,
  };
}

export function renderTicketMessages(messages: SupportMessage[], tr?: Translator): string {
  return messages
    .map((m) => {
      const badge =
        m.senderRole === 'admin'
          ? tr
            ? tr('ticket_sender_admin')
            : '🛡️ <b>Support</b>'
          : tr
            ? tr('ticket_sender_user')
            : '👤 <b>User</b>';
      return `${badge}\n${escapeHtml(m.body)}`;
    })
    .join('\n\n');
}

export function renderUserTicketDetail(
  ticket: SupportTicket,
  messages: SupportMessage[],
  tr: Translator,
  banner?: string,
): ScreenView {
  const header = tr(
    'support_ticket_header',
    { id: ticket.id, status: formatTicketStatus(tr, ticket.status), subject: ticket.subject },
    ['status'],
  );
  const thread = renderTicketMessages(messages, tr);
  const parts = [banner, header, thread].filter(Boolean);

  const rows: InlineKeyboardButton[][] = [];
  if (ticket.status !== 'closed') {
    rows.push([
      inlineButton(tr('support_btn_reply'), `sup:r:${ticket.id}`),
      inlineButton(tr('support_btn_close'), `sup:c:${ticket.id}`),
    ]);
  }
  rows.push([
    inlineButton(tr('btn_refresh'), `sup:v:${ticket.id}`),
    inlineButton(tr('btn_back'), 'sup:l:1'),
  ]);
  return { text: parts.join('\n\n'), keyboard: rows };
}

export function renderPrompt(
  promptText: string,
  tr: Translator,
  cancelCallback = 'cancel',
  extraButtons?: InlineKeyboardButton[],
): ScreenView {
  const rows: InlineKeyboardButton[][] = [];
  if (extraButtons && extraButtons.length > 0) rows.push(extraButtons);
  rows.push([inlineButton(tr('btn_cancel'), cancelCallback)]);
  return { text: promptText, keyboard: rows };
}
