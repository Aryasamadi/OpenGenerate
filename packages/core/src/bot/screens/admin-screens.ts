import type { InlineKeyboardButton } from '@grammyjs/types';
import {
  ALL_MESSAGE_KEYS,
  type Locale,
  type MessageKey,
  type Translator,
} from '../../i18n/index.js';
import type { JobStatus } from '../../jobs/queue.js';
import type { UiTextEntry } from '../../services/ui-texts.js';
import type {
  LocaleScope,
  MandatoryChannel,
  SupportMessage,
  SupportTicket,
  TicketFilter,
  TicketStatus,
} from '../../storage/phase1-repositories.js';
import type {
  AuditEntry,
  PageResult,
  User,
  UserListFilter,
  UserStats,
} from '../../storage/repositories.js';
import { escapeHtml } from '../../telegram/html.js';
import { inlineButton, paginationRow, type ScreenView } from '../panel.js';
import { formatRole, formatTicketStatus, renderTicketMessages } from './user-screens.js';

export interface AdminDashboardData {
  users: UserStats;
  jobs: Record<JobStatus, number>;
  tickets: Record<TicketStatus, number>;
  mandatoryActive: number;
  customTexts: number;
  globalAutomation: boolean;
}

export function renderAdminDashboard(data: AdminDashboardData, tr: Translator): ScreenView {
  const autoBadge = data.globalAutomation ? tr('status_on') : tr('status_off');
  const autoBtn = data.globalAutomation
    ? tr('btn_admin_automation_on')
    : tr('btn_admin_automation_off');

  const body = tr(
    'admin_body',
    {
      usersTotal: data.users.total,
      channelAdmins: data.users.channelAdmins,
      usersAdmins: data.users.admins,
      usersBanned: data.users.banned,
      automation: autoBadge,
      ticketsOpen: data.tickets.open,
      mandatoryActive: data.mandatoryActive,
      customTexts: data.customTexts,
      jobsQueued: data.jobs.queued,
      jobsRunning: data.jobs.running,
      jobsDone: data.jobs.done,
      jobsDead: data.jobs.dead,
    },
    ['automation'],
  );

  return {
    text: `${tr('admin_title')}\n\n${body}`,
    keyboard: [
      [
        inlineButton(tr('btn_admin_users'), 'adm:ul:a:1'),
        inlineButton(tr('btn_admin_channels'), 'adm:chl:x:1'),
      ],
      [
        inlineButton(tr('btn_admin_ai'), 'ai:pl:1'),
        inlineButton(tr('btn_admin_billing'), 'adm:bil'),
      ],
      [
        inlineButton(tr('btn_admin_tickets'), 'adm:tl:o:1'),
        inlineButton(tr('btn_admin_mandatory'), 'adm:ml:1'),
      ],
      [
        inlineButton(tr('btn_admin_broadcasts'), 'adm:bcl:1'),
        inlineButton(tr('btn_admin_health'), 'adm:hlt'),
      ],
      [
        inlineButton(tr('btn_admin_report'), 'adm:rep'),
        inlineButton(tr('btn_admin_audit'), 'adm:aud:1'),
      ],
      [inlineButton(tr('btn_admin_texts'), 'adm:xl:en:a:1'), inlineButton(autoBtn, 'adm:auto')],
      [inlineButton(tr('btn_refresh'), 'adm:home'), inlineButton(tr('btn_back_home'), 'home')],
    ],
  };
}

// ---------------------------------------------------------------------------
// Users Management
// ---------------------------------------------------------------------------

export function encodeUserFilter(f: UserListFilter): string {
  switch (f) {
    case 'all':
      return 'a';
    case 'user':
      return 'u';
    case 'channel_admin':
      return 'c';
    case 'super_admin':
      return 's';
    case 'banned':
      return 'b';
  }
}

export function decodeUserFilter(code: string | undefined): UserListFilter {
  switch (code) {
    case 'u':
      return 'user';
    case 'c':
      return 'channel_admin';
    case 's':
      return 'super_admin';
    case 'b':
      return 'banned';
    default:
      return 'all';
  }
}

function userFilterLabel(filter: UserListFilter, tr: Translator): string {
  switch (filter) {
    case 'user':
      return tr('btn_filter_users');
    case 'channel_admin':
      return tr('btn_filter_ch_admins');
    case 'super_admin':
      return tr('btn_filter_admins');
    case 'banned':
      return tr('btn_filter_banned');
    default:
      return tr('btn_filter_all');
  }
}

function markActive(label: string, active: boolean): string {
  return active ? `• ${label} •` : label;
}

export function renderAdminUsersList(
  filter: UserListFilter,
  page: PageResult<User>,
  tr: Translator,
): ScreenView {
  const fCode = encodeUserFilter(filter);
  // Strictly binary (max 2 buttons per row)
  const rows: InlineKeyboardButton[][] = [
    [
      inlineButton(markActive(tr('btn_filter_all'), filter === 'all'), 'adm:ul:a:1'),
      inlineButton(markActive(tr('btn_filter_users'), filter === 'user'), 'adm:ul:u:1'),
    ],
    [
      inlineButton(
        markActive(tr('btn_filter_ch_admins'), filter === 'channel_admin'),
        'adm:ul:c:1',
      ),
      inlineButton(markActive(tr('btn_filter_admins'), filter === 'super_admin'), 'adm:ul:s:1'),
    ],
    [
      inlineButton(markActive(tr('btn_filter_banned'), filter === 'banned'), 'adm:ul:b:1'),
      inlineButton(tr('btn_search_user'), 'adm:us'),
    ],
  ];

  for (const u of page.items) {
    const icon = u.isBanned
      ? '⛔'
      : u.role === 'super_admin'
        ? '🛡️'
        : u.role === 'channel_admin'
          ? '📢'
          : '👤';
    const handle = u.username ? `@${u.username}` : u.firstName || String(u.id);
    rows.push([inlineButton(`${icon} ${handle.slice(0, 26)} (${u.id})`, `adm:uv:${u.id}`)]);
  }

  const nav = paginationRow(
    page.page,
    page.totalPages,
    (p) => `adm:ul:${fCode}:${p}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back'), 'adm:home')]);

  const summary = tr('admin_users_summary', {
    filter: userFilterLabel(filter, tr),
    total: page.total,
    page: page.page,
    totalPages: page.totalPages,
  });
  const emptyNote = page.items.length === 0 ? `\n\n${tr('admin_users_empty')}` : '';

  return {
    text: `${tr('admin_users_title')}\n${summary}${emptyNote}`,
    keyboard: rows,
  };
}

export function renderAdminUserSearchResults(
  query: string,
  results: User[],
  tr: Translator,
): ScreenView {
  const rows: InlineKeyboardButton[][] = results.map((u) => {
    const icon = u.isBanned ? '⛔' : u.role === 'super_admin' ? '🛡️' : '👤';
    const handle = u.username ? `@${u.username}` : u.firstName || String(u.id);
    return [inlineButton(`${icon} ${handle.slice(0, 26)} (${u.id})`, `adm:uv:${u.id}`)];
  });
  rows.push([
    inlineButton(tr('btn_search_user'), 'adm:us'),
    inlineButton(tr('btn_back'), 'adm:ul:a:1'),
  ]);

  const text =
    results.length === 0
      ? tr('admin_user_search_empty', { query })
      : tr('admin_user_search_results', { query, count: results.length });
  return { text, keyboard: rows };
}

export function renderAdminUserDetail(
  target: User,
  tr: Translator,
  walletBalance?: number,
): ScreenView {
  const fullName = [target.firstName, target.lastName].filter(Boolean).join(' ') || '—';
  const username = target.username ? `@${target.username}` : '—';
  const status = target.isBanned
    ? tr('admin_user_banned', { reason: target.banReason ?? '—' })
    : tr('admin_user_active');

  let text = tr('admin_user_detail', {
    id: target.id,
    name: fullName,
    username,
    role: formatRole(tr, target.role),
    locale: target.locale ?? target.languageCode ?? '—',
    status,
  });
  if (walletBalance !== undefined) {
    text += `\n${tr('admin_wallet_line', { balance: walletBalance })}`;
  }

  // Strictly binary (max 2 buttons per row)
  const rows: InlineKeyboardButton[][] = [
    [
      target.isBanned
        ? inlineButton(tr('btn_unban_user'), `adm:uu:${target.id}`)
        : inlineButton(tr('btn_ban_user'), `adm:ub:${target.id}`),
      inlineButton(tr('btn_admin_wallet_adjust'), `adm:uw:${target.id}`),
    ],
    [
      inlineButton(
        markActive(tr('btn_role_user'), target.role === 'user'),
        `adm:ur:${target.id}:u`,
      ),
      inlineButton(
        markActive(tr('btn_role_ch_admin'), target.role === 'channel_admin'),
        `adm:ur:${target.id}:c`,
      ),
    ],
    [
      inlineButton(
        markActive(tr('btn_role_super'), target.role === 'super_admin'),
        `adm:ur:${target.id}:s`,
      ),
      inlineButton(tr('btn_back'), 'adm:ul:a:1'),
    ],
  ];

  return { text, keyboard: rows };
}

// ---------------------------------------------------------------------------
// Support Tickets (Admin)
// ---------------------------------------------------------------------------

export function encodeTicketFilter(f: TicketFilter): string {
  switch (f) {
    case 'open':
      return 'o';
    case 'answered':
      return 'a';
    case 'closed':
      return 'c';
    case 'all':
      return 'x';
  }
}

export function decodeTicketFilter(code: string | undefined): TicketFilter {
  switch (code) {
    case 'a':
      return 'answered';
    case 'c':
      return 'closed';
    case 'x':
      return 'all';
    default:
      return 'open';
  }
}

function ticketFilterLabel(filter: TicketFilter, tr: Translator): string {
  switch (filter) {
    case 'open':
      return tr('btn_filter_open');
    case 'answered':
      return tr('btn_filter_answered');
    case 'closed':
      return tr('btn_filter_closed');
    default:
      return tr('btn_filter_all');
  }
}

export function renderAdminTicketsList(
  filter: TicketFilter,
  page: PageResult<SupportTicket>,
  tr: Translator,
): ScreenView {
  const fCode = encodeTicketFilter(filter);
  // Strictly binary (max 2 buttons per row)
  const rows: InlineKeyboardButton[][] = [
    [
      inlineButton(markActive(tr('btn_filter_open'), filter === 'open'), 'adm:tl:o:1'),
      inlineButton(markActive(tr('btn_filter_answered'), filter === 'answered'), 'adm:tl:a:1'),
    ],
    [
      inlineButton(markActive(tr('btn_filter_closed'), filter === 'closed'), 'adm:tl:c:1'),
      inlineButton(markActive(tr('btn_filter_all'), filter === 'all'), 'adm:tl:x:1'),
    ],
  ];

  for (const tk of page.items) {
    const icon = tk.status === 'open' ? '🟢' : tk.status === 'answered' ? '💬' : '🔒';
    rows.push([
      inlineButton(
        `${icon} #${tk.id} [u:${tk.userId}] ${tk.subject.slice(0, 24)}`,
        `adm:tv:${tk.id}`,
      ),
    ]);
  }

  const nav = paginationRow(
    page.page,
    page.totalPages,
    (p) => `adm:tl:${fCode}:${p}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back'), 'adm:home')]);

  const summary = tr('admin_tickets_summary', {
    filter: ticketFilterLabel(filter, tr),
    total: page.total,
    page: page.page,
    totalPages: page.totalPages,
  });
  const empty = page.items.length === 0 ? `\n\n${tr('admin_tickets_empty')}` : '';

  return { text: `${tr('admin_tickets_title')}\n${summary}${empty}`, keyboard: rows };
}

export function renderAdminTicketDetail(
  ticket: SupportTicket,
  messages: SupportMessage[],
  owner: User | null,
  tr: Translator,
): ScreenView {
  const header = tr(
    'support_ticket_header',
    { id: ticket.id, status: formatTicketStatus(tr, ticket.status), subject: ticket.subject },
    ['status'],
  );
  const ownerLine = owner
    ? `👤 <code>${owner.id}</code> (${escapeHtml(owner.firstName)}${owner.username ? ` · @${escapeHtml(owner.username)}` : ''})`
    : `👤 <code>${ticket.userId}</code>`;

  const thread = renderTicketMessages(messages, tr);
  const rows: InlineKeyboardButton[][] = [
    [
      inlineButton(tr('support_btn_reply'), `adm:tr:${ticket.id}`),
      ticket.status === 'closed'
        ? inlineButton(tr('btn_admin_reopen_ticket'), `adm:to:${ticket.id}`)
        : inlineButton(tr('support_btn_close'), `adm:tc:${ticket.id}`),
    ],
    [
      inlineButton(tr('btn_admin_inspect_owner'), `adm:uv:${ticket.userId}`),
      inlineButton(tr('btn_back'), 'adm:tl:o:1'),
    ],
  ];

  return { text: `${header}\n${ownerLine}\n\n${thread}`, keyboard: rows };
}

// ---------------------------------------------------------------------------
// Mandatory Channels (Admin)
// ---------------------------------------------------------------------------

export function formatScope(scope: LocaleScope, tr: Translator): string {
  switch (scope) {
    case 'en':
      return tr('btn_scope_en');
    case 'fa':
      return tr('btn_scope_fa');
    default:
      return tr('btn_scope_all');
  }
}

export function renderAdminMandatoryList(
  page: PageResult<MandatoryChannel>,
  tr: Translator,
): ScreenView {
  const rows: InlineKeyboardButton[][] = [[inlineButton(tr('btn_mship_add'), 'adm:ma')]];
  for (const ch of page.items) {
    const icon = ch.isActive ? '🟢' : '🔴';
    const scopeTag = ch.localeScope.toUpperCase();
    rows.push([inlineButton(`${icon} [${scopeTag}] ${ch.title.slice(0, 28)}`, `adm:mv:${ch.id}`)]);
  }
  const nav = paginationRow(
    page.page,
    page.totalPages,
    (p) => `adm:ml:${p}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back'), 'adm:home')]);

  const summary = tr('admin_mship_summary', {
    total: page.total,
    page: page.page,
    totalPages: page.totalPages,
  });
  const empty = page.items.length === 0 ? `\n\n${tr('admin_mship_empty')}` : '';
  return { text: `${tr('admin_mship_title')}\n${summary}${empty}`, keyboard: rows };
}

export function renderAdminMandatoryDetail(ch: MandatoryChannel, tr: Translator): ScreenView {
  const text = tr(
    'admin_mship_detail',
    {
      id: ch.id,
      title: ch.title,
      chatId: ch.chatId,
      inviteUrl: ch.inviteUrl,
      scope: formatScope(ch.localeScope, tr),
      status: ch.isActive ? tr('status_on') : tr('status_off'),
    },
    ['status'],
  );
  return {
    text,
    keyboard: [
      [
        inlineButton(
          ch.isActive ? tr('btn_mship_disable') : tr('btn_mship_enable'),
          `adm:mt:${ch.id}`,
        ),
        inlineButton(tr('btn_mship_delete'), `adm:md:${ch.id}`),
      ],
      [inlineButton(tr('btn_back'), 'adm:ml:1')],
    ],
  };
}

export function renderMandatoryScopePicker(tr: Translator): ScreenView {
  return {
    text: tr('admin_mship_add_scope_prompt'),
    keyboard: [
      [inlineButton(tr('btn_scope_all'), 'adm:mas:all')],
      [
        inlineButton(tr('btn_scope_en'), 'adm:mas:en'),
        inlineButton(tr('btn_scope_fa'), 'adm:mas:fa'),
      ],
      [inlineButton(tr('btn_cancel'), 'adm:ml:1')],
    ],
  };
}

// ---------------------------------------------------------------------------
// UI Texts Editor (Admin)
// ---------------------------------------------------------------------------

export function keyIndexOf(key: MessageKey): number {
  return ALL_MESSAGE_KEYS.indexOf(key);
}

export function renderAdminTextsList(
  targetLocale: Locale,
  filter: 'all' | 'custom',
  page: PageResult<UiTextEntry>,
  tr: Translator,
): ScreenView {
  const fCode = filter === 'custom' ? 'c' : 'a';
  const rows: InlineKeyboardButton[][] = [
    [
      inlineButton(markActive('🇬🇧 EN', targetLocale === 'en'), `adm:xl:en:${fCode}:1`),
      inlineButton(markActive('🇮🇷 FA', targetLocale === 'fa'), `adm:xl:fa:${fCode}:1`),
    ],
    [
      inlineButton(markActive(tr('btn_texts_all'), filter === 'all'), `adm:xl:${targetLocale}:a:1`),
      inlineButton(
        markActive(tr('btn_texts_custom'), filter === 'custom'),
        `adm:xl:${targetLocale}:c:1`,
      ),
    ],
  ];

  for (const item of page.items) {
    const idx = keyIndexOf(item.key);
    const badge = item.overrideValue !== null ? '✏️' : '📦';
    rows.push([
      inlineButton(`${badge} ${item.key}`, `adm:xv:${targetLocale}:${fCode}:${page.page}:${idx}`),
    ]);
  }

  const nav = paginationRow(
    page.page,
    page.totalPages,
    (p) => `adm:xl:${targetLocale}:${fCode}:${p}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back'), 'adm:home')]);

  const summary = tr('admin_texts_summary', {
    lang: targetLocale.toUpperCase(),
    filter: filter === 'custom' ? tr('btn_texts_custom') : tr('btn_texts_all'),
    total: page.total,
    page: page.page,
    totalPages: page.totalPages,
  });

  return { text: `${tr('admin_texts_title')}\n${summary}`, keyboard: rows };
}

export function renderAdminTextDetail(
  entry: UiTextEntry,
  filter: 'all' | 'custom',
  page: number,
  tr: Translator,
): ScreenView {
  const fCode = filter === 'custom' ? 'c' : 'a';
  const idx = keyIndexOf(entry.key);
  const placeholders =
    entry.placeholders.length > 0 ? entry.placeholders.map((p) => `{${p}}`).join(', ') : '—';
  const text = tr('admin_text_detail', {
    key: entry.key,
    lang: entry.locale.toUpperCase(),
    status:
      entry.overrideValue !== null ? tr('admin_text_custom_badge') : tr('admin_text_default_badge'),
    placeholders,
    current: entry.effectiveValue,
  });

  const actionRow: InlineKeyboardButton[] = [
    inlineButton(tr('btn_text_edit'), `adm:xe:${entry.locale}:${fCode}:${page}:${idx}`),
  ];
  if (entry.overrideValue !== null) {
    actionRow.push(
      inlineButton(tr('btn_text_reset'), `adm:xr:${entry.locale}:${fCode}:${page}:${idx}`),
    );
  }

  return {
    text,
    keyboard: [
      actionRow,
      [inlineButton(tr('btn_back'), `adm:xl:${entry.locale}:${fCode}:${page}`)],
    ],
  };
}

// ---------------------------------------------------------------------------
// Audit Log (Admin)
// ---------------------------------------------------------------------------

export function renderAdminAudit(page: PageResult<AuditEntry>, tr: Translator): ScreenView {
  const summary = tr('admin_audit_summary', {
    total: page.total,
    page: page.page,
    totalPages: page.totalPages,
  });
  const body =
    page.items.length === 0
      ? tr('admin_audit_empty')
      : page.items
          .map((e) => {
            const actor = e.actorId === null ? 'system' : String(e.actorId);
            const target = e.targetType ? ` → ${e.targetType}:${e.targetId ?? ''}` : '';
            return `• <code>#${e.id}</code> <b>${escapeHtml(e.action)}</b> (${escapeHtml(actor)}${escapeHtml(target)})`;
          })
          .join('\n');

  const rows: InlineKeyboardButton[][] = [];
  const nav = paginationRow(
    page.page,
    page.totalPages,
    (p) => `adm:aud:${p}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([
    inlineButton(tr('btn_refresh'), `adm:aud:${page.page}`),
    inlineButton(tr('btn_back'), 'adm:home'),
  ]);

  return {
    text: `${tr('admin_audit_title')}\n${summary}\n\n${body}`,
    keyboard: rows,
  };
}
