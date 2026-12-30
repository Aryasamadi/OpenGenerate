import type { InlineKeyboardButton } from '@grammyjs/types';
import type { Translator } from '../../i18n/index.js';
import type { Channel, ChannelStatus } from '../../storage/phase3-repositories.js';
import type { PageResult } from '../../storage/repositories.js';
import { inlineButton, paginationRow, type ScreenView } from '../panel.js';

export function channelStatusIcon(status: ChannelStatus): string {
  switch (status) {
    case 'active':
      return '🟢';
    case 'paused':
      return '⏸️';
    case 'permissions_error':
      return '⚠️';
    case 'archived':
      return '🗄️';
  }
}

export function channelStatusLabel(status: ChannelStatus, tr: Translator): string {
  switch (status) {
    case 'active':
      return tr('ch_status_active');
    case 'paused':
      return tr('ch_status_paused');
    case 'permissions_error':
      return tr('ch_status_error');
    case 'archived':
      return tr('ch_status_archived');
  }
}

function formatQuietHours(ch: Channel, tr: Translator): string {
  if (ch.quietHoursStart === null || ch.quietHoursEnd === null) return tr('ch_off_label');
  const s = String(ch.quietHoursStart).padStart(2, '0');
  const e = String(ch.quietHoursEnd).padStart(2, '0');
  return `${s}:00–${e}:00`;
}

export function renderChannelsList(
  page: PageResult<Channel>,
  quota: { used: number; limit: number },
  tr: Translator,
): ScreenView {
  const rows: InlineKeyboardButton[][] = [[inlineButton(tr('btn_ch_add'), 'ch:add')]];

  for (const ch of page.items) {
    const icon = channelStatusIcon(ch.status);
    rows.push([inlineButton(`${icon} ${ch.title.slice(0, 32)}`, `ch:v:${ch.id}`)]);
  }

  const nav = paginationRow(
    page.page,
    page.totalPages,
    (p) => `ch:l:${p}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_ch_ownership_hub'), 'ch:own')]);
  rows.push([inlineButton(tr('btn_back_home'), 'home')]);

  const summary = tr('channels_summary', {
    used: quota.used,
    limit: quota.limit,
    page: page.page,
    totalPages: page.totalPages,
  });
  const empty = page.items.length === 0 ? `\n\n${tr('channels_empty')}` : '';

  return { text: `${tr('channels_title')}\n${summary}${empty}`, keyboard: rows };
}

export function renderChannelOwnershipMenu(tr: Translator): ScreenView {
  return {
    text: `${tr('ch_ownership_title')}\n\n${tr('ch_ownership_body')}`,
    keyboard: [
      [inlineButton(tr('btn_ch_claim'), 'ch:clm'), inlineButton(tr('btn_ch_recover'), 'ch:rec')],
      [inlineButton(tr('btn_back'), 'ch:l:1')],
    ],
  };
}

export function renderChannelDetail(ch: Channel, tr: Translator, banner?: string): ScreenView {
  const handle = ch.username ? `@${ch.username}` : tr('ch_private_label');
  const publishMode =
    ch.publishMode === 'auto' ? tr('publish_mode_auto') : tr('publish_mode_manual');
  let body = tr(
    'ch_detail_body',
    {
      title: ch.title,
      handle,
      chatId: ch.telegramChatId,
      status: channelStatusLabel(ch.status, tr),
      canPost: ch.botCanPost ? '✅' : '❌',
      canEdit: ch.botCanEdit ? '✅' : '❌',
      canDelete: ch.botCanDelete ? '✅' : '❌',
      linked: ch.linkedChatId ? `✅ (${ch.linkedChatId})` : '❌',
      publishMode,
      lang: ch.language.toUpperCase(),
      tz: ch.timezone,
      quiet: formatQuietHours(ch, tr),
    },
    ['status'],
  );
  if (ch.permissionError) {
    body += tr('ch_perm_error_box', { error: ch.permissionError });
  }
  const text = banner ? `${banner}\n\n${body}` : body;

  const toggleBtn =
    ch.status === 'active'
      ? inlineButton(tr('btn_ch_pause'), `ch:tog:${ch.id}`)
      : inlineButton(tr('btn_ch_resume'), `ch:tog:${ch.id}`);

  const rows: InlineKeyboardButton[][] = [
    [
      inlineButton(tr('btn_ch_posts'), `pip:l:${ch.id}:p:1`),
      inlineButton(tr('btn_ch_full_test'), `pip:e2e:${ch.id}`),
    ],
    [
      inlineButton(tr('btn_ch_sources'), `src:l:${ch.id}:1`),
      inlineButton(tr('btn_ch_ai'), `ai:cl:${ch.id}:1`),
    ],
    [toggleBtn, inlineButton(tr('btn_ch_settings_hub'), `ch:cfg:${ch.id}`)],
    [inlineButton(tr('btn_back'), 'ch:l:1')],
  ];

  return { text, keyboard: rows };
}

export function renderChannelSettingsHub(ch: Channel, tr: Translator): ScreenView {
  return {
    text: `${tr('ch_settings_hub_title', { title: ch.title })}\n\n${tr('ch_settings_hub_body')}`,
    keyboard: [
      [
        inlineButton(tr('btn_ch_publishing'), `ch:pub:${ch.id}`),
        inlineButton(tr('btn_ch_content'), `ch:cnt:${ch.id}`),
      ],
      [
        inlineButton(tr('btn_ch_qa_hub'), `qa:v:${ch.id}`),
        inlineButton(tr('btn_ch_verify'), `ch:ver:${ch.id}`),
      ],
      [
        inlineButton(tr('btn_ch_transfer'), `ch:trn:${ch.id}`),
        inlineButton(tr('btn_ch_archive'), `ch:arcc:${ch.id}`),
      ],
      [inlineButton(tr('btn_back'), `ch:v:${ch.id}`)],
    ],
  };
}

export function renderChannelArchiveConfirm(ch: Channel, tr: Translator): ScreenView {
  return {
    text: `${tr('ch_archive_confirm_title')}\n\n${tr('ch_archive_confirm_body', {
      title: ch.title,
    })}`,
    keyboard: [
      [inlineButton(tr('btn_ch_archive_confirm'), `ch:arc:${ch.id}`)],
      [inlineButton(tr('btn_cancel'), `ch:cfg:${ch.id}`)],
    ],
  };
}

export function renderChannelPublishing(ch: Channel, tr: Translator): ScreenView {
  const modeLabel = ch.publishMode === 'auto' ? tr('publish_mode_auto') : tr('publish_mode_manual');
  const crState = ch.contentConfig.continueReadingEnabled ? tr('yes_badge') : tr('no_badge');
  const text = `${tr('ch_pub_title', { title: ch.title })}\n\n${tr('ch_pub_body', {
    publishMode: modeLabel,
    lang: ch.language.toUpperCase(),
    tz: ch.timezone,
    quiet: formatQuietHours(ch, tr),
  })}`;
  return {
    text,
    keyboard: [
      [
        inlineButton(tr('btn_ch_toggle_mode', { mode: modeLabel }), `ch:pm:${ch.id}`),
        inlineButton(
          tr('btn_ch_toggle_lang', { lang: ch.language.toUpperCase() }),
          `ch:lg:${ch.id}`,
        ),
      ],
      [
        inlineButton(tr('btn_ch_set_tz'), `ch:tz:${ch.id}`),
        inlineButton(tr('btn_ch_set_quiet'), `ch:qh:${ch.id}`),
      ],
      [inlineButton(tr('btn_ch_continue_reading', { state: crState }), `ch:cr:${ch.id}`)],
      [inlineButton(tr('btn_back'), `ch:cfg:${ch.id}`)],
    ],
  };
}

export function renderChannelContent(ch: Channel, tr: Translator): ScreenView {
  const cfg = ch.contentConfig;
  const text = `${tr('ch_cnt_title', { title: ch.title })}\n\n${tr('ch_cnt_body', {
    topics: cfg.topics.length > 0 ? cfg.topics.join(', ') : '—',
    style: cfg.style,
    maxWords: cfg.maxWords,
    maxHashtags: cfg.maxHashtags,
    adFilter: cfg.adFilterEnabled ? tr('yes_badge') : tr('no_badge'),
    minRel: cfg.minRelevanceScore,
    qa: cfg.qaEnabled ? tr('yes_badge') : tr('no_badge'),
    sig: cfg.signature ? '✅' : '—',
    prompt: cfg.aiPrompt ? '✅' : '—',
  })}`;
  return {
    text,
    keyboard: [
      [
        inlineButton(tr('btn_ch_topics'), `ch:tp:${ch.id}`),
        inlineButton(tr('btn_ch_style', { style: cfg.style }), `ch:st:${ch.id}`),
      ],
      [
        inlineButton(
          tr('btn_ch_adfilter', { state: cfg.adFilterEnabled ? tr('yes_badge') : tr('no_badge') }),
          `ch:af:${ch.id}`,
        ),
      ],
      [
        inlineButton(tr('btn_ch_signature'), `ch:sg:${ch.id}`),
        inlineButton(tr('btn_ch_prompt'), `ch:pr:${ch.id}`),
      ],
      [inlineButton(tr('btn_back'), `ch:cfg:${ch.id}`)],
    ],
  };
}

export function renderTransferTokenScreen(
  ch: Channel,
  rawToken: string,
  tr: Translator,
): ScreenView {
  return {
    text: tr('ch_transfer_issued', { title: ch.title, token: rawToken }),
    keyboard: [
      [inlineButton(tr('btn_ch_revoke_tokens'), `ch:rev:${ch.id}`)],
      [inlineButton(tr('btn_back'), `ch:v:${ch.id}`)],
    ],
  };
}

export function renderCreatorRecoveryIssued(
  ch: Channel,
  rawToken: string,
  tr: Translator,
): ScreenView {
  return {
    text: tr('ch_recover_issued', { title: ch.title, token: rawToken }),
    keyboard: [
      [inlineButton(tr('btn_ch_claim'), 'ch:clm')],
      [inlineButton(tr('btn_back'), 'ch:l:1')],
    ],
  };
}

// ---------------------------------------------------------------------------
// Super Admin Channel Oversight
// ---------------------------------------------------------------------------

export function decodeChannelFilter(code: string | undefined): 'all' | ChannelStatus {
  switch (code) {
    case 'a':
      return 'active';
    case 'p':
      return 'paused';
    case 'e':
      return 'permissions_error';
    case 'r':
      return 'archived';
    default:
      return 'all';
  }
}

export function encodeChannelFilter(f: 'all' | ChannelStatus): string {
  switch (f) {
    case 'active':
      return 'a';
    case 'paused':
      return 'p';
    case 'permissions_error':
      return 'e';
    case 'archived':
      return 'r';
    default:
      return 'x';
  }
}

export function renderAdminChannelsList(
  filter: 'all' | ChannelStatus,
  page: PageResult<Channel>,
  tr: Translator,
): ScreenView {
  const fCode = encodeChannelFilter(filter);
  const rows: InlineKeyboardButton[][] = [
    [
      inlineButton(filter === 'all' ? '• All •' : 'All', 'adm:chl:x:1'),
      inlineButton(filter === 'active' ? '• Active •' : 'Active', 'adm:chl:a:1'),
      inlineButton(filter === 'permissions_error' ? '• Error •' : 'Error', 'adm:chl:e:1'),
      inlineButton(filter === 'paused' ? '• Paused •' : 'Paused', 'adm:chl:p:1'),
    ],
  ];
  for (const ch of page.items) {
    rows.push([
      inlineButton(
        `${channelStatusIcon(ch.status)} #${ch.id} ${ch.title.slice(0, 22)} [u:${ch.ownerUserId}]`,
        `adm:chv:${ch.id}`,
      ),
    ]);
  }
  const nav = paginationRow(
    page.page,
    page.totalPages,
    (p) => `adm:chl:${fCode}:${p}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back'), 'adm:home')]);
  const empty = page.items.length === 0 ? `\n\n${tr('admin_channels_empty')}` : '';
  return { text: `${tr('admin_channels_title')}${empty}`, keyboard: rows };
}

export function renderAdminChannelDetail(ch: Channel, tr: Translator): ScreenView {
  const base = renderChannelDetail(ch, tr);
  const ownerLine = `\n• Owner: <code>${ch.ownerUserId}</code>`;
  return {
    text: `${base.text}${ownerLine}`,
    keyboard: [
      [
        inlineButton(tr('btn_ch_verify'), `adm:chver:${ch.id}`),
        inlineButton(tr('btn_admin_issue_recovery'), `adm:chrec:${ch.id}`),
      ],
      [
        inlineButton(tr('btn_admin_inspect_owner'), `adm:uv:${ch.ownerUserId}`),
        inlineButton(tr('btn_ch_archive'), `adm:charc:${ch.id}`),
      ],
      [inlineButton(tr('btn_back'), 'adm:chl:x:1')],
    ],
  };
}
