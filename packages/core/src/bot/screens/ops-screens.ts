import type { InlineKeyboardButton } from '@grammyjs/types';
import type { Translator } from '../../i18n/index.js';
import type { JobDetail } from '../../jobs/queue.js';
import type { PlatformStatsReport, SystemHealthReport } from '../../services/ops.js';
import type {
  Broadcast,
  BroadcastAudience,
  BroadcastStatus,
} from '../../storage/phase8-repositories.js';
import type { PageResult } from '../../storage/repositories.js';
import { escapeHtml } from '../../telegram/html.js';
import { inlineButton, paginationRow, type ScreenView } from '../panel.js';

function formatUsdFromMicros(micros: number): string {
  const usd = micros / 1_000_000;
  return `$${usd.toFixed(usd >= 1 ? 2 : 4)}`;
}

export function broadcastStatusIcon(status: BroadcastStatus): string {
  switch (status) {
    case 'draft':
      return '📝';
    case 'queued':
      return '⏳';
    case 'running':
      return '🚀';
    case 'completed':
      return '✅';
    case 'cancelled':
      return '🛑';
    case 'failed':
      return '❌';
  }
}

export function formatAudienceLabel(audience: BroadcastAudience, tr: Translator): string {
  switch (audience) {
    case 'channel_admins':
      return tr('btn_ops_aud_ch');
    case 'locale_fa':
      return tr('btn_ops_aud_fa');
    case 'locale_en':
      return tr('btn_ops_aud_en');
    case 'active_subs':
      return tr('btn_ops_aud_sub');
    default:
      return tr('btn_ops_aud_all');
  }
}

export function decodeAudienceCode(code: string | undefined): BroadcastAudience {
  switch (code) {
    case 'ch':
      return 'channel_admins';
    case 'fa':
      return 'locale_fa';
    case 'en':
      return 'locale_en';
    case 'sub':
      return 'active_subs';
    default:
      return 'all';
  }
}

// ---------------------------------------------------------------------------
// Broadcasts
// ---------------------------------------------------------------------------

export function renderAdminBroadcastsList(page: PageResult<Broadcast>, tr: Translator): ScreenView {
  const rows: InlineKeyboardButton[][] = [[inlineButton(tr('btn_ops_bcast_new'), 'adm:bcn')]];
  for (const b of page.items) {
    const icon = broadcastStatusIcon(b.status);
    rows.push([
      inlineButton(
        `${icon} #${b.id} [${b.targetAudience}] ${b.sentCount}/${b.totalRecipients}`,
        `adm:bcv:${b.id}`,
      ),
    ]);
  }
  const nav = paginationRow(
    page.page,
    page.totalPages,
    (p) => `adm:bcl:${p}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back'), 'adm:home')]);

  const title = tr('ops_bcast_title');
  const summary = tr('ops_bcast_summary', {
    total: page.total,
    page: page.page,
    totalPages: page.totalPages,
  });
  const empty = page.items.length === 0 ? `\n\n${tr('ops_bcast_empty')}` : '';
  return { text: `${title}\n${summary}${empty}`, keyboard: rows };
}

export function renderAdminBroadcastAudiencePicker(tr: Translator): ScreenView {
  return {
    text: tr('ops_bcast_audience_prompt'),
    keyboard: [
      [inlineButton(tr('btn_ops_aud_all'), 'adm:bca:all')],
      [
        inlineButton(tr('btn_ops_aud_ch'), 'adm:bca:ch'),
        inlineButton(tr('btn_ops_aud_sub'), 'adm:bca:sub'),
      ],
      [
        inlineButton(tr('btn_ops_aud_fa'), 'adm:bca:fa'),
        inlineButton(tr('btn_ops_aud_en'), 'adm:bca:en'),
      ],
      [inlineButton(tr('btn_back'), 'adm:bcl:1')],
    ],
  };
}

export function renderAdminBroadcastDetail(
  b: Broadcast,
  tr: Translator,
  banner?: string,
): ScreenView {
  let meta = tr('ops_bcast_detail_meta', {
    id: b.id,
    status: `${broadcastStatusIcon(b.status)} ${b.status}`,
    audience: formatAudienceLabel(b.targetAudience, tr),
    sent: b.sentCount,
    total: b.totalRecipients,
    blocked: b.blockedCount,
    failed: b.failedCount,
  });
  if (b.lastError) {
    meta += tr('ops_bcast_err_line', { error: b.lastError });
  }
  const preview = `${tr('ops_bcast_preview_hdr')}${b.bodyHtml}`;
  const full = `${banner ? `${banner}\n\n` : ''}${meta}${preview}`.slice(0, 4000);

  const rows: InlineKeyboardButton[][] = [];
  if (b.status === 'draft') {
    rows.push([
      inlineButton(tr('btn_ops_bcast_send'), `adm:bcs:${b.id}`),
      inlineButton(tr('btn_ops_bcast_cancel'), `adm:bcc:${b.id}`),
    ]);
  } else if (b.status === 'queued' || b.status === 'running') {
    rows.push([
      inlineButton(tr('btn_refresh'), `adm:bcv:${b.id}`),
      inlineButton(tr('btn_ops_bcast_cancel'), `adm:bcc:${b.id}`),
    ]);
  } else {
    rows.push([inlineButton(tr('btn_refresh'), `adm:bcv:${b.id}`)]);
  }
  rows.push([inlineButton(tr('btn_back'), 'adm:bcl:1')]);

  return { text: full, keyboard: rows };
}

// ---------------------------------------------------------------------------
// System Health & Dead-Letter Queue
// ---------------------------------------------------------------------------

export function renderAdminSystemHealth(h: SystemHealthReport, tr: Translator): ScreenView {
  const verdict =
    h.verdict === 'healthy'
      ? tr('ops_health_verdict_healthy')
      : h.verdict === 'degraded'
        ? tr('ops_health_verdict_degraded')
        : tr('ops_health_verdict_critical');

  const body = tr(
    'ops_health_body',
    {
      verdict,
      auto: h.globalAutomation ? tr('status_on') : tr('status_off'),
      queued: h.jobs.counts.queued,
      overdue: h.jobs.overdueQueued,
      running: h.jobs.counts.running,
      expired: h.jobs.expiredLeases,
      dead: h.jobs.counts.dead,
      chActive: h.channels.active,
      chPaused: h.channels.paused,
      chErr: h.channels.permissionsError,
      srcActive: h.sources.active,
      srcTotal: h.sources.total,
      srcFail: h.sources.failing,
      postPub24: h.posts.published24h,
      postRev: h.posts.pendingReview,
      postSched: h.posts.scheduled,
      postFail: h.posts.failed,
      postUnc: h.posts.uncertain,
      qaAns: h.qa24h.answered,
      qaFail: h.qa24h.failed,
      qaQuota: h.qa24h.quotaExceeded,
      qaLat: h.qa24h.avgLatencyMs,
      aiActive: h.ai.activePublic,
      aiTotal: h.ai.totalPublic,
      aiOpen: h.ai.circuitOpen,
      aiDeg: h.ai.degraded,
      aiErr24: h.ai.usage24h.errorRequests,
      aiReq24: h.ai.usage24h.totalRequests,
      bcActive: h.broadcasts.queued + h.broadcasts.running,
      bcDone: h.broadcasts.completed,
    },
    ['auto'],
  );

  let text = `${tr('ops_health_title')}\n\n${body}`;
  if (h.alerts.length > 0) {
    text += `${tr('ops_health_alerts_hdr')}${h.alerts.map((a) => `• ${escapeHtml(a)}`).join('\n')}`;
  }
  if (h.sources.topFailing.length > 0) {
    const lines = h.sources.topFailing.map(
      (s) =>
        `• #${s.id} <b>${escapeHtml(s.name)}</b> (${s.consecutiveErrors}x): <i>${escapeHtml((s.lastError ?? 'error').slice(0, 70))}</i>`,
    );
    text += `${tr('ops_health_failing_src_hdr')}${lines.join('\n')}`;
  }

  return {
    text: text.slice(0, 4000),
    keyboard: [
      [
        inlineButton(tr('btn_ops_dlq', { count: h.jobs.counts.dead }), 'adm:dlq:1'),
        inlineButton(tr('btn_ops_maint'), 'adm:mnt'),
      ],
      [inlineButton(tr('btn_admin_report'), 'adm:rep'), inlineButton(tr('btn_ai_health'), 'ai:st')],
      [
        inlineButton(tr('btn_admin_test_job'), 'adm:ping'),
        inlineButton(tr('btn_refresh'), 'adm:hlt'),
      ],
      [inlineButton(tr('btn_back'), 'adm:home')],
    ],
  };
}

export function renderAdminDeadJobs(page: PageResult<JobDetail>, tr: Translator): ScreenView {
  const title = tr('ops_dlq_title');
  const summary = tr('ops_dlq_summary', {
    total: page.total,
    page: page.page,
    totalPages: page.totalPages,
  });

  const lines: string[] = [title, summary];
  const rows: InlineKeyboardButton[][] = [];

  if (page.total > 0) {
    rows.push([
      inlineButton(tr('btn_ops_dlq_retry_all'), 'adm:dlra'),
      inlineButton(tr('btn_ops_dlq_purge'), 'adm:dlp'),
    ]);
  }

  if (page.items.length === 0) {
    lines.push('', tr('ops_dlq_empty'));
  } else {
    lines.push('');
    for (const j of page.items) {
      const err = escapeHtml((j.lastError ?? 'unknown error').slice(0, 120));
      lines.push(
        `💀 <b>#${j.id}</b> <code>${escapeHtml(j.kind)}</code> (${j.attempts}/${j.maxAttempts})\n   <i>${err}</i>`,
      );
      rows.push([
        inlineButton(tr('btn_ops_dlq_retry_one', { id: j.id }), `adm:dlr:${j.id}:${page.page}`),
      ]);
    }
  }

  const nav = paginationRow(
    page.page,
    page.totalPages,
    (p) => `adm:dlq:${p}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back'), 'adm:hlt')]);

  return { text: lines.join('\n').slice(0, 4000), keyboard: rows };
}

// ---------------------------------------------------------------------------
// Platform Statistics & Executive Report
// ---------------------------------------------------------------------------

export function renderAdminPlatformReport(r: PlatformStatsReport, tr: Translator): ScreenView {
  const aiOkPct24 =
    r.ai.usage24h.totalRequests > 0
      ? Math.round((r.ai.usage24h.okRequests / r.ai.usage24h.totalRequests) * 100)
      : 100;

  const body = tr('ops_report_body', {
    uTotal: r.users.total,
    uNew24: r.users.new24h,
    uNew7: r.users.new7d,
    uAct24: r.users.active24h,
    uAct7: r.users.active7d,
    uChAdm: r.users.channelAdmins,
    uSAdm: r.users.superAdmins,
    uBan: r.users.banned,
    uFa: r.users.localeFa,
    uEn: r.users.localeEn,
    uUnset: r.users.localeUnset,
    subAct: r.monetization.activeSubscriptions,
    recPend: r.monetization.pendingReceipts,
    ord24: r.monetization.paidOrders24h,
    ord7: r.monetization.paidOrders7d,
    rev7: r.monetization.starsRevenue7d,
    rev30: r.monetization.starsRevenue30d,
    walBal: r.monetization.walletCreditsCirculating,
    chAct: r.automation.channelsActive,
    chTot: r.automation.channelsTotal,
    srcAct: r.automation.sourcesActive,
    it24: r.automation.itemsDiscovered24h,
    it7: r.automation.itemsDiscovered7d,
    p24: r.automation.postsPublished24h,
    p7: r.automation.postsPublished7d,
    pAll: r.automation.postsPublishedAllTime,
    pRev: r.automation.postsPendingReview,
    q24: r.automation.qaAnswered24h,
    q7: r.automation.qaAnswered7d,
    aiReq24: r.ai.usage24h.totalRequests,
    aiOkPct24,
    aiTok24: r.ai.usage24h.promptTokens + r.ai.usage24h.completionTokens,
    aiCost24: formatUsdFromMicros(r.ai.usage24h.estimatedCostMicros),
    aiReq7: r.ai.usage7d.totalRequests,
    aiTok7: r.ai.usage7d.promptTokens + r.ai.usage7d.completionTokens,
    aiCost7: formatUsdFromMicros(r.ai.usage7d.estimatedCostMicros),
    tkOpen: r.ops.openTickets,
    mship: r.ops.mandatoryChannelsActive,
    uiTxt: r.ops.customUiTexts,
    bcDone: r.ops.broadcastsCompleted,
  });

  return {
    text: `${tr('ops_report_title')}\n\n${body}`.slice(0, 4000),
    keyboard: [
      [
        inlineButton(tr('btn_admin_health'), 'adm:hlt'),
        inlineButton(tr('btn_admin_broadcasts'), 'adm:bcl:1'),
      ],
      [inlineButton(tr('btn_refresh'), 'adm:rep'), inlineButton(tr('btn_back'), 'adm:home')],
    ],
  };
}
