import type { InlineKeyboardButton } from '@grammyjs/types';
import type { Translator } from '../../i18n/index.js';
import type {
  ChannelDiagnosticResult,
  DiagnosticFailureCode,
  DiagnosticStageKey,
  DiagnosticStageResult,
  EndToEndTestResult,
} from '../../services/pipeline.js';
import type { Channel } from '../../storage/phase3-repositories.js';
import type { ChannelPost, PostListFilter, PostStatus } from '../../storage/phase6-repositories.js';
import type { PageResult } from '../../storage/repositories.js';
import { escapeHtml } from '../../telegram/html.js';
import { inlineButton, paginationRow, type ScreenView, urlButton } from '../panel.js';

export function decodePostFilter(code: string | undefined): PostListFilter {
  switch (code) {
    case 's':
      return 'scheduled';
    case 'd':
      return 'published';
    case 'f':
      return 'failed';
    case 't':
      return 'trash';
    default:
      return 'pending';
  }
}

export function encodePostFilter(f: PostListFilter): string {
  switch (f) {
    case 'scheduled':
      return 's';
    case 'published':
      return 'd';
    case 'failed':
      return 'f';
    case 'trash':
      return 't';
    default:
      return 'p';
  }
}

function postStatusIcon(status: PostStatus): string {
  switch (status) {
    case 'pending_review':
      return '⏳';
    case 'approved':
    case 'scheduled':
    case 'publishing':
      return '🕒';
    case 'published':
      return '✅';
    case 'uncertain':
      return '❓';
    case 'failed':
      return '⚠️';
    case 'rejected':
      return '❌';
    case 'deleted':
      return '🗑️';
  }
}

function formatUnix(ts: number | null): string {
  if (!ts) return '—';
  return `${new Date(ts * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

export function renderProgressBar(percent: number): string {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const filled = Math.round(clamped / 10);
  return `[${'▓'.repeat(filled)}${'░'.repeat(10 - filled)}] ${clamped}%`;
}

export function renderChannelPostsList(
  channel: Channel,
  filter: PostListFilter,
  page: PageResult<ChannelPost>,
  counts: Record<PostListFilter, number>,
  tr: Translator,
): ScreenView {
  const fCode = encodePostFilter(filter);
  const tab = (f: PostListFilter, labelKey: Parameters<Translator>[0], c: string) =>
    inlineButton(filter === f ? `• ${tr(labelKey)} •` : tr(labelKey), `pip:l:${channel.id}:${c}:1`);

  // Strictly binary (2 buttons per row)
  const rows: InlineKeyboardButton[][] = [
    [tab('pending', 'pip_tab_pending', 'p'), tab('scheduled', 'pip_tab_scheduled', 's')],
    [tab('published', 'pip_tab_published', 'd'), tab('failed', 'pip_tab_failed', 'f')],
    [
      tab('trash', 'pip_tab_trash', 't'),
      inlineButton(tr('btn_src_process_pending'), `pip:proc:${channel.id}`),
    ],
  ];

  for (const post of page.items) {
    const icon = postStatusIcon(post.status);
    const label = `${icon} #${post.id} ${post.title.slice(0, 28)} (${post.relevanceScore}%)`;
    rows.push([inlineButton(label, `pip:v:${post.id}`)]);
  }

  const nav = paginationRow(
    page.page,
    page.totalPages,
    (pg) => `pip:l:${channel.id}:${fCode}:${pg}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back'), `ch:v:${channel.id}`)]);

  const title = tr('pip_list_title', { title: channel.title });
  const summary = tr('pip_list_summary', {
    pending: counts.pending,
    scheduled: counts.scheduled,
    published: counts.published,
    failed: counts.failed,
  });
  const empty = page.items.length === 0 ? `\n\n${tr('pip_list_empty')}` : '';

  return { text: `${title}\n${summary}${empty}`, keyboard: rows };
}

function postStatusLabel(status: PostStatus, tr: Translator): string {
  switch (status) {
    case 'pending_review':
      return tr('pip_status_pending_review');
    case 'approved':
      return tr('pip_status_approved');
    case 'scheduled':
      return tr('pip_status_scheduled');
    case 'publishing':
      return tr('pip_status_publishing');
    case 'published':
      return tr('pip_status_published');
    case 'uncertain':
      return tr('pip_status_uncertain');
    case 'failed':
      return tr('pip_status_failed');
    case 'rejected':
      return tr('pip_status_rejected');
    case 'deleted':
      return tr('pip_status_deleted');
  }
}

function postMediaLabel(mediaType: 'photo' | 'video' | null, tr: Translator): string {
  if (mediaType === 'photo') return tr('pip_media_photo');
  if (mediaType === 'video') return tr('pip_media_video');
  return tr('pip_media_text');
}

export function renderPostDetail(
  post: ChannelPost,
  channel: Channel,
  tr: Translator,
  banner?: string,
): ScreenView {
  let meta = tr('pip_detail_meta', {
    id: post.id,
    channel: channel.title,
    status: `${postStatusIcon(post.status)} ${postStatusLabel(post.status, tr)}`,
    score: post.relevanceScore,
    category: post.category ?? '—',
    media: postMediaLabel(post.mediaType, tr),
    model: post.aiModelId ?? '—',
    sched: formatUnix(post.publishedAt ?? post.scheduledFor),
  });

  if (post.isAd) {
    meta += tr('pip_detail_ad_flag', { reason: post.adReason ?? tr('pip_ad_flagged_default') });
  }
  if (post.telegramMessageId !== null) {
    meta += tr('pip_detail_tg_msg', { msgId: post.telegramMessageId });
  }
  if (post.lastError) {
    meta += tr('pip_detail_err_box', { error: post.lastError });
  }

  // Safely clip preview so total Telegram panel message always stays well below 4096 chars
  const previewBudget = Math.max(400, 3400 - meta.length);
  const preview =
    post.renderedHtml.length <= previewBudget
      ? post.renderedHtml
      : `${escapeHtml(post.renderedHtml.replace(/<[^>]+>/g, '').slice(0, previewBudget - 1))}…`;

  const body = `${meta}${tr('pip_detail_preview_hdr')}${preview}`;
  const text = banner ? `${banner}\n\n${body}` : body;

  const rows: InlineKeyboardButton[][] = [];
  if (post.status === 'pending_review') {
    rows.push([
      inlineButton(tr('btn_pip_approve'), `pip:ap:${post.id}`),
      inlineButton(tr('btn_pip_publish_now'), `pip:pn:${post.id}`),
    ]);
    rows.push([
      inlineButton(tr('btn_pip_edit'), `pip:ed:${post.id}`),
      inlineButton(tr('btn_pip_reject'), `pip:rj:${post.id}`),
    ]);
    rows.push([inlineButton(tr('btn_pip_delete'), `pip:dl:${post.id}`)]);
  } else if (post.status === 'scheduled' || post.status === 'approved') {
    rows.push([
      inlineButton(tr('btn_pip_publish_now'), `pip:pn:${post.id}`),
      inlineButton(tr('btn_pip_edit'), `pip:ed:${post.id}`),
    ]);
    rows.push([inlineButton(tr('btn_pip_delete'), `pip:dl:${post.id}`)]);
  } else if (post.status === 'failed' || post.status === 'uncertain') {
    rows.push([
      inlineButton(tr('btn_pip_retry'), `pip:rt:${post.id}`),
      inlineButton(tr('btn_pip_edit'), `pip:ed:${post.id}`),
    ]);
    rows.push([inlineButton(tr('btn_pip_delete'), `pip:dl:${post.id}`)]);
  } else if (post.status === 'rejected' || post.status === 'deleted') {
    rows.push([inlineButton(tr('btn_pip_recover'), `pip:rc:${post.id}`)]);
  }

  const backTab =
    post.status === 'pending_review'
      ? 'p'
      : post.status === 'scheduled' || post.status === 'approved' || post.status === 'publishing'
        ? 's'
        : post.status === 'published'
          ? 'd'
          : post.status === 'failed' || post.status === 'uncertain'
            ? 'f'
            : 't';
  rows.push([inlineButton(tr('btn_back'), `pip:l:${channel.id}:${backTab}:1`)]);

  return { text, keyboard: rows };
}

export function renderEndToEndTestResult(res: EndToEndTestResult, tr: Translator): ScreenView {
  const title = tr('pip_e2e_title', { title: res.channel.title });
  const adFlag = res.blockedKeyword
    ? tr('pip_e2e_keyword_blocked', { keyword: res.blockedKeyword })
    : res.isAd
      ? tr('pip_e2e_ad_yes', { reason: res.adReason ?? tr('pip_ad_flagged_default') })
      : tr('pip_e2e_ad_clean');
  const decision = res.wouldPublish ? tr('pip_e2e_pass') : tr('pip_e2e_filter');

  const meta = tr(
    'pip_e2e_meta',
    {
      source: res.sourceName,
      model: res.aiModel ?? '—',
      latencyMs: res.latencyMs,
      category: res.category,
      score: res.relevanceScore,
      minScore: res.minRelevanceScore,
      adFlag,
      decision,
    },
    ['decision'],
  );

  const previewBudget = Math.max(400, 3200 - meta.length);
  const preview =
    res.renderedHtml.length <= previewBudget
      ? res.renderedHtml
      : `${escapeHtml(res.renderedHtml.replace(/<[^>]+>/g, '').slice(0, previewBudget - 1))}…`;

  return {
    text: `${title}\n\n${meta}${tr('pip_detail_preview_hdr')}${preview}`,
    keyboard: [
      [inlineButton(tr('btn_ch_e2e'), `pip:e2e:${res.channel.id}`)],
      [inlineButton(tr('btn_back'), `ch:v:${res.channel.id}`)],
    ],
  };
}

function diagStageLabel(key: DiagnosticStageKey, tr: Translator): string {
  switch (key) {
    case 'channel_permissions':
      return tr('diag_stage_perms');
    case 'ai_connection':
      return tr('diag_stage_ai_conn');
    case 'content_extraction':
      return tr('diag_stage_extract');
    case 'ai_generation':
      return tr('diag_stage_ai_gen');
    case 'formatting':
      return tr('diag_stage_format');
    case 'telegram_publish':
      return tr('diag_stage_publish');
  }
}

function diagFailureReason(code: DiagnosticFailureCode, tr: Translator): string {
  switch (code) {
    case 'incorrect_channel_config':
      return tr('diag_err_incorrect_channel_config');
    case 'missing_bot_permissions':
      return tr('diag_err_missing_bot_permissions');
    case 'missing_publish_permissions':
      return tr('diag_err_missing_publish_permissions');
    case 'channel_paused':
      return tr('diag_err_channel_paused');
    case 'no_ai_provider':
      return tr('diag_err_no_ai_provider');
    case 'no_ai_model':
      return tr('diag_err_no_ai_model');
    case 'provider_circuit_open':
      return tr('diag_err_provider_circuit_open');
    case 'provider_connection_failed':
      return tr('diag_err_provider_connection_failed');
    case 'invalid_api_key':
      return tr('diag_err_invalid_api_key');
    case 'unsupported_model':
      return tr('diag_err_unsupported_model');
    case 'ai_rate_limited':
      return tr('diag_err_ai_rate_limited');
    case 'invalid_ai_response':
      return tr('diag_err_invalid_ai_response');
    case 'ai_request_failed':
      return tr('diag_err_ai_request_failed');
    case 'content_extraction_failed':
      return tr('diag_err_content_extraction_failed');
    case 'formatting_error':
      return tr('diag_err_formatting_error');
    case 'telegram_api_error':
      return tr('diag_err_telegram_api_error');
  }
}

const PROGRESS_STAGE_ORDER: readonly DiagnosticStageKey[] = [
  'channel_permissions',
  'ai_connection',
  'content_extraction',
  'ai_generation',
  'formatting',
  'telegram_publish',
];

/**
 * Live progress message rendered in a separate status message below the channel panel
 * while "تست کامل کانال / Full Channel Test" executes stage by stage.
 */
export function renderDiagnosticProgress(
  channelTitle: string,
  percent: number,
  activeStage: DiagnosticStageKey | null,
  completed: ReadonlyMap<DiagnosticStageKey, DiagnosticStageResult['status']>,
  tr: Translator,
): string {
  const lines: string[] = [
    tr('diag_progress_title', { title: channelTitle }),
    `<code>${renderProgressBar(percent)}</code>`,
    '',
  ];

  for (const key of PROGRESS_STAGE_ORDER) {
    const doneStatus = completed.get(key);
    let icon = '⬜';
    if (doneStatus === 'ok') icon = '✅';
    else if (doneStatus === 'warn') icon = '⚠️';
    else if (doneStatus === 'fail') icon = '❌';
    else if (doneStatus === 'skipped') icon = '⏭️';
    else if (activeStage === key) icon = '⏳';

    const label = diagStageLabel(key, tr);
    lines.push(
      activeStage === key && !doneStatus ? `${icon} <b>${label}…</b>` : `${icon} ${label}`,
    );
  }

  return lines.join('\n');
}

/**
 * Quick executive report rendered when the Full Channel Test progress bar hits 100%,
 * showing what happened, an opening excerpt of the generated post (or plain-language failure reason),
 * and a direct URL button straight to that published test post in the channel.
 */
export function renderChannelDiagnosticQuickReport(
  res: ChannelDiagnosticResult,
  tr: Translator,
  opts?: { showTech?: boolean; banner?: string },
): ScreenView {
  const showTech = opts?.showTech === true;
  const lines: string[] = [];

  if (opts?.banner) {
    lines.push(opts.banner, '');
  }

  lines.push(tr('diag_title', { title: res.channel.title }));
  lines.push(`<code>${renderProgressBar(100)}</code>`, '');

  const failedStage = res.stages.find((s) => s.status === 'fail');
  if (res.ok && res.testMessageId !== null) {
    lines.push(tr('diag_quick_ok_published'));
    const sec = (res.totalLatencyMs / 1000).toFixed(1);
    const metaParts: string[] = [];
    if (res.aiModelId) metaParts.push(`🤖 <code>${escapeHtml(res.aiModelId)}</code>`);
    if (res.mediaType) metaParts.push(res.mediaType === 'video' ? '🎬' : '🖼️');
    metaParts.push(`⏱ ${sec}s`);
    lines.push(metaParts.join(' · '));
  } else if (res.ok) {
    lines.push(tr('diag_verdict_ok'));
  } else {
    lines.push(tr('diag_quick_fail_hdr'));
    if (failedStage) {
      const stageName = diagStageLabel(failedStage.key, tr);
      const reason = failedStage.code
        ? diagFailureReason(failedStage.code, tr)
        : escapeHtml(failedStage.detail ?? tr('unknown_error'));
      const detailLine =
        failedStage.code && failedStage.detail
          ? `\n<code>${escapeHtml(failedStage.detail.slice(0, 240))}</code>`
          : '';
      lines.push(`<blockquote><b>${stageName}:</b>\n${reason}${detailLine}</blockquote>`);
    }
  }

  if (res.postPreviewSnippet) {
    lines.push('');
    lines.push(tr('diag_quick_snippet_hdr'));
    lines.push(`<blockquote>${escapeHtml(res.postPreviewSnippet)}</blockquote>`);
  }

  lines.push('');
  for (const st of res.stages) {
    const icon =
      st.status === 'ok' ? '✅' : st.status === 'warn' ? '⚠️' : st.status === 'fail' ? '❌' : '⏭️';
    const lat = st.latencyMs !== undefined && st.latencyMs > 0 ? ` (${st.latencyMs}ms)` : '';
    lines.push(`${icon} <b>${diagStageLabel(st.key, tr)}</b>${lat}`);
    if (st.code && st.status !== 'ok') {
      lines.push(`   ↳ ${diagFailureReason(st.code, tr)}`);
      if (st.detail) {
        lines.push(`   ↳ <code>${escapeHtml(st.detail.slice(0, 180))}</code>`);
      }
    } else if (st.key === 'content_extraction' && res.usedSyntheticSample) {
      lines.push(`   ↳ <i>${tr('diag_sample_synthetic_note')}</i>`);
    }
  }

  let body = lines.join('\n');
  if (showTech && res.technicalDetails.length > 0) {
    const techLines = res.technicalDetails.map((d) => `• <code>${escapeHtml(d)}</code>`).join('\n');
    body += `${tr('diag_tech_hdr')}${techLines}`;
  }

  const rows: InlineKeyboardButton[][] = [];
  if (res.testPostUrl) {
    rows.push([urlButton(tr('btn_diag_open_post'), res.testPostUrl)]);
  }
  if (res.testMessageId !== null) {
    const actionRow: InlineKeyboardButton[] = [
      inlineButton(tr('btn_diag_delete_post'), `pip:e2ed:${res.channel.id}:${res.testMessageId}`),
    ];
    if (res.technicalDetails.length > 0) {
      actionRow.push(
        inlineButton(
          showTech ? tr('btn_diag_hide_tech') : tr('btn_diag_show_tech'),
          `pip:e2et:${res.channel.id}:${showTech ? '0' : '1'}`,
        ),
      );
    }
    rows.push(actionRow);
  } else {
    const actionRow: InlineKeyboardButton[] = [
      inlineButton(tr('btn_ch_full_test'), `pip:e2e:${res.channel.id}`),
    ];
    if (res.technicalDetails.length > 0) {
      actionRow.push(
        inlineButton(
          showTech ? tr('btn_diag_hide_tech') : tr('btn_diag_show_tech'),
          `pip:e2et:${res.channel.id}:${showTech ? '0' : '1'}`,
        ),
      );
    }
    rows.push(actionRow);
  }

  return { text: body, keyboard: rows, disableWebPagePreview: true };
}

export function renderChannelDiagnostic(
  res: ChannelDiagnosticResult,
  tr: Translator,
  opts?: { showTech?: boolean; banner?: string },
): ScreenView {
  const showTech = opts?.showTech === true;
  const lines: string[] = [];

  if (opts?.banner) {
    lines.push(opts.banner, '');
  }

  lines.push(tr('diag_title', { title: res.channel.title }), '');
  lines.push(res.ok ? tr('diag_verdict_ok') : tr('diag_verdict_fail'), '');

  for (const st of res.stages) {
    const icon =
      st.status === 'ok' ? '✅' : st.status === 'warn' ? '⚠️' : st.status === 'fail' ? '❌' : '⏭️';
    const lat = st.latencyMs !== undefined && st.latencyMs > 0 ? ` (${st.latencyMs}ms)` : '';
    const extraModel =
      st.key === 'ai_connection' && st.status === 'ok' && res.aiModelId
        ? ` · <code>${escapeHtml(res.aiModelId)}</code>`
        : '';
    lines.push(`${icon} <b>${diagStageLabel(st.key, tr)}</b>${extraModel}${lat}`);
    if (st.code) {
      lines.push(`   ↳ ${diagFailureReason(st.code, tr)}`);
      if (st.detail) {
        lines.push(`   ↳ <code>${escapeHtml(st.detail.slice(0, 180))}</code>`);
      }
    } else if (st.key === 'content_extraction' && res.usedSyntheticSample && st.status === 'ok') {
      lines.push(`   ↳ <i>${tr('diag_sample_synthetic_note')}</i>`);
    }
  }

  let body = lines.join('\n');

  if (showTech && res.technicalDetails.length > 0) {
    const techLines = res.technicalDetails.map((d) => `• <code>${escapeHtml(d)}</code>`).join('\n');
    body += `${tr('diag_tech_hdr')}${techLines}`;
  }

  if (res.renderedHtml) {
    const previewBudget = Math.max(300, 3500 - body.length);
    const preview =
      res.renderedHtml.length <= previewBudget
        ? res.renderedHtml
        : `${escapeHtml(res.renderedHtml.replace(/<[^>]+>/g, '').slice(0, previewBudget - 1))}…`;
    body += `${tr('pip_detail_preview_hdr')}${preview}`;
  }

  const rows: InlineKeyboardButton[][] = [];
  if (res.testMessageId !== null) {
    const liveRow: InlineKeyboardButton[] = [];
    if (res.testPostUrl) {
      liveRow.push(urlButton(tr('btn_diag_open_post'), res.testPostUrl));
    }
    liveRow.push(
      inlineButton(tr('btn_diag_delete_post'), `pip:e2ed:${res.channel.id}:${res.testMessageId}`),
    );
    rows.push(liveRow);
  } else if (res.ok && res.renderedHtml) {
    rows.push([inlineButton(tr('btn_diag_send_live'), `pip:e2es:${res.channel.id}`)]);
  }

  if (res.technicalDetails.length > 0) {
    rows.push([
      inlineButton(
        showTech ? tr('btn_diag_hide_tech') : tr('btn_diag_show_tech'),
        `pip:e2et:${res.channel.id}:${showTech ? '0' : '1'}`,
      ),
    ]);
  }

  rows.push([
    inlineButton(tr('btn_ch_full_test'), `pip:e2e:${res.channel.id}`),
    inlineButton(tr('btn_back'), `ch:v:${res.channel.id}`),
  ]);

  return { text: body, keyboard: rows, disableWebPagePreview: true };
}
