import type { InlineKeyboardButton } from '@grammyjs/types';
import type { Translator } from '../../i18n/index.js';
import type { SourceTestResult } from '../../services/sources.js';
import type { Channel } from '../../storage/phase3-repositories.js';
import type { ContentItem, ContentSource } from '../../storage/phase4-repositories.js';
import type { PageResult } from '../../storage/repositories.js';
import { escapeAttr, escapeHtml } from '../../telegram/html.js';
import { inlineButton, paginationRow, type ScreenView } from '../panel.js';

export function formatInterval(seconds: number): string {
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  return `${Math.round(seconds / 3600)}h`;
}

function sourceIcon(s: ContentSource): string {
  if (!s.isActive) return '⏸️';
  if (s.consecutiveErrors > 0) return '⚠️';
  return '🟢';
}

function formatUnix(ts: number | null): string {
  if (!ts) return '—';
  return new Date(ts * 1000).toISOString().slice(0, 16).replace('T', ' ');
}

export function renderChannelSourcesList(
  channel: Channel,
  page: PageResult<ContentSource>,
  limit: number,
  tr: Translator,
): ScreenView {
  const rows: InlineKeyboardButton[][] = [
    [
      inlineButton(tr('btn_src_add'), `src:a:${channel.id}`),
      inlineButton(tr('btn_src_items'), `src:i:${channel.id}:1`),
    ],
  ];

  for (const s of page.items) {
    const label = `${sourceIcon(s)} [${s.kind.toUpperCase()}] ${s.name.slice(0, 26)}`;
    rows.push([inlineButton(label, `src:v:${s.id}`)]);
  }

  const nav = paginationRow(
    page.page,
    page.totalPages,
    (p) => `src:l:${channel.id}:${p}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back'), `ch:v:${channel.id}`)]);

  const title = tr('src_list_title', { title: channel.title });
  const summary = tr('src_list_summary', {
    used: page.total,
    limit,
    page: page.page,
    totalPages: page.totalPages,
  });
  const empty = page.items.length === 0 ? `\n\n${tr('src_list_empty')}` : '';

  return { text: `${title}\n${summary}${empty}`, keyboard: rows };
}

export function renderSourceKindPicker(channel: Channel, tr: Translator): ScreenView {
  return {
    text: tr('src_kind_prompt', { title: channel.title }),
    keyboard: [
      [
        inlineButton(tr('btn_src_kind_rss'), `src:ak:${channel.id}:rss`),
        inlineButton(tr('btn_src_kind_api'), `src:ak:${channel.id}:api`),
      ],
      [
        inlineButton(tr('btn_src_kind_sitemap'), `src:ak:${channel.id}:sitemap`),
        inlineButton(tr('btn_src_kind_html'), `src:ak:${channel.id}:html`),
      ],
      [inlineButton(tr('btn_back'), `src:l:${channel.id}:1`)],
    ],
  };
}

export function renderSourceDetail(
  source: ContentSource,
  channel: Channel,
  tr: Translator,
  banner?: string,
): ScreenView {
  const interval = formatInterval(source.pollIntervalSec);
  const status = source.isActive ? tr('src_status_active') : tr('src_status_paused');
  const fullArticle = source.config.fetchFullArticle ? tr('yes_badge') : tr('no_badge');
  const creds = source.hasCredentials ? tr('src_creds_set') : tr('src_creds_none');

  let body = tr(
    'src_detail_body',
    {
      name: source.name,
      kind: source.kind.toUpperCase(),
      channel: channel.title,
      url: source.url,
      status,
      interval,
      fullArticle,
      creds,
      totalDiscovered: source.totalItemsDiscovered,
      lastPolled: formatUnix(source.lastPolledAt),
    },
    ['status', 'fullArticle', 'creds'],
  );

  if (source.lastError) {
    body += tr('src_error_box', { count: source.consecutiveErrors, error: source.lastError });
  }

  const text = banner ? `${banner}\n\n${body}` : body;
  const toggleBtn = source.isActive
    ? inlineButton(tr('btn_src_pause'), `src:g:${source.id}`)
    : inlineButton(tr('btn_src_activate'), `src:g:${source.id}`);

  return {
    text,
    keyboard: [
      [
        inlineButton(tr('btn_src_test'), `src:t:${source.id}`),
        inlineButton(tr('btn_src_poll'), `src:p:${source.id}`),
      ],
      [toggleBtn, inlineButton(tr('btn_src_interval', { interval }), `src:iv:${source.id}`)],
      [
        inlineButton(
          tr('btn_src_full_article', { state: source.config.fetchFullArticle ? 'ON' : 'OFF' }),
          `src:fa:${source.id}`,
        ),
        inlineButton(tr('btn_src_config'), `src:c:${source.id}`),
      ],
      [
        inlineButton(tr('btn_src_creds'), `src:k:${source.id}`),
        inlineButton(tr('btn_src_delete'), `src:d:${source.id}`),
      ],
      [inlineButton(tr('btn_back'), `src:l:${channel.id}:1`)],
    ],
  };
}

export function renderSourceTestResult(res: SourceTestResult, tr: Translator): ScreenView {
  const header = tr('src_test_title', { name: res.source.name });
  const summary = tr('src_test_summary', {
    status: res.httpStatus,
    elapsedMs: res.elapsedMs,
    found: res.foundCount,
    newCount: res.newCount,
    dupCount: res.duplicateCount,
  });

  let samplesBlock = '';
  if (res.samples.length === 0) {
    samplesBlock = `\n\n${tr('src_test_empty')}`;
  } else {
    const lines = res.samples.map((s, idx) => {
      const badge = s.isDuplicate ? '🔁' : '🆕';
      const media = s.mediaCount > 0 ? ` 📎${s.mediaCount}` : '';
      const titleHtml = s.url
        ? `<a href="${escapeAttr(s.url)}">${escapeHtml(s.title.slice(0, 80))}</a>`
        : escapeHtml(s.title.slice(0, 80));
      const preview = s.bodyPreview ? `\n   <i>${escapeHtml(s.bodyPreview.slice(0, 100))}</i>` : '';
      return `${idx + 1}. ${badge} ${titleHtml}${media}${preview}`;
    });
    samplesBlock = `\n\n${lines.join('\n')}`;
  }

  const warnBlock =
    res.warnings.length > 0
      ? tr('src_test_warnings', { warnings: res.warnings.map((w) => `• ${w}`).join('\n') })
      : '';

  return {
    text: `${header}\n\n${summary}${samplesBlock}${warnBlock}`,
    keyboard: [
      [
        inlineButton(tr('btn_src_poll'), `src:p:${res.source.id}`),
        inlineButton(tr('btn_src_test'), `src:t:${res.source.id}`),
      ],
      [inlineButton(tr('btn_back'), `src:v:${res.source.id}`)],
    ],
  };
}

export function renderSourceDeleteConfirm(source: ContentSource, tr: Translator): ScreenView {
  return {
    text: tr('src_delete_confirm_prompt', { name: source.name }),
    keyboard: [
      [
        inlineButton(tr('btn_src_delete_confirm'), `src:dc:${source.id}`),
        inlineButton(tr('btn_cancel'), `src:v:${source.id}`),
      ],
    ],
  };
}

export function renderDiscoveredItems(
  channel: Channel,
  page: PageResult<ContentItem>,
  tr: Translator,
): ScreenView {
  const header = tr('src_items_title', { title: channel.title });
  const summary = tr('src_items_summary', {
    total: page.total,
    page: page.page,
    totalPages: page.totalPages,
  });

  let body = '';
  if (page.items.length === 0) {
    body = `\n\n${tr('src_items_empty')}`;
  } else {
    const lines = page.items.map((item) => {
      const media = item.media.length > 0 ? ` 📎${item.media.length}` : '';
      const link = item.canonicalUrl
        ? `<a href="${escapeAttr(item.canonicalUrl)}">${escapeHtml(item.title.slice(0, 72))}</a>`
        : escapeHtml(item.title.slice(0, 72));
      return `• <code>#${item.id}</code> ${link}${media} <i>[${escapeHtml(item.status)}]</i>`;
    });
    body = `\n\n${lines.join('\n')}`;
  }

  const rows: InlineKeyboardButton[][] = [];
  if (page.total > 0) {
    rows.push([inlineButton(tr('btn_src_process_pending'), `pip:proc:${channel.id}`)]);
  }
  const nav = paginationRow(
    page.page,
    page.totalPages,
    (p) => `src:i:${channel.id}:${p}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back'), `src:l:${channel.id}:1`)]);

  return { text: `${header}\n${summary}${body}`, keyboard: rows };
}
