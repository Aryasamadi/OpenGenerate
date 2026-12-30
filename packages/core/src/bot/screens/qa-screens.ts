import type { InlineKeyboardButton } from '@grammyjs/types';
import type { Translator } from '../../i18n/index.js';
import type { ChannelQaDashboard, QaDryRunResult } from '../../services/qa.js';
import type { Channel } from '../../storage/phase3-repositories.js';
import type { QaInteraction, QaInteractionStatus } from '../../storage/phase7-repositories.js';
import type { PageResult } from '../../storage/repositories.js';
import { escapeHtml } from '../../telegram/html.js';
import { inlineButton, paginationRow, type ScreenView } from '../panel.js';

function qaStatusBadge(status: QaInteractionStatus): string {
  switch (status) {
    case 'answered':
      return '✅';
    case 'pending':
    case 'processing':
      return '⏳';
    case 'quota_exceeded':
      return '🚫';
    case 'skipped':
      return '⏭️';
    case 'failed':
      return '⚠️';
  }
}

export function renderChannelQaHub(
  dash: ChannelQaDashboard,
  tr: Translator,
  banner?: string,
): ScreenView {
  const ch = dash.channel;
  const cfg = ch.contentConfig;
  const triggerLabel =
    cfg.qaTriggerMode === 'reply' ? tr('qa_trigger_reply') : tr('qa_trigger_mention');
  const scopeLabel = cfg.qaOnlyTrackedPosts ? tr('qa_scope_tracked') : tr('qa_scope_all');
  const limitToday = dash.entitlements.plan.allowDiscussionQa
    ? dash.entitlements.plan.dailyAiRequests
    : 0;

  const title = tr('qa_hub_title', { title: ch.title });
  const body = tr('qa_hub_body', {
    status: cfg.qaEnabled ? tr('qa_status_on') : tr('qa_status_off'),
    planAccess: dash.entitlements.plan.allowDiscussionQa ? tr('qa_plan_ok') : tr('qa_plan_locked'),
    linkedGroup: ch.linkedChatId ? String(ch.linkedChatId) : '—',
    usedToday: dash.entitlements.usageToday.qaAnswers,
    limitToday,
    trigger: triggerLabel,
    cooldown: cfg.qaCooldownSec,
    maxWords: cfg.qaMaxAnswerWords,
    scope: scopeLabel,
    customPrompt: cfg.qaSystemPrompt ? '✅' : '—',
    ans24: dash.stats24h.answered,
    fail24: dash.stats24h.failed + dash.stats24h.quotaExceeded,
    lat24: dash.stats24h.avgLatencyMs,
    ans7: dash.stats7d.answered,
    tot7: dash.stats7d.total,
  });

  const text = banner ? `${banner}\n\n${title}\n\n${body}` : `${title}\n\n${body}`;

  const toggleBtn = cfg.qaEnabled
    ? inlineButton(tr('btn_qa_disable'), `qa:tog:${ch.id}`)
    : inlineButton(tr('btn_qa_enable'), `qa:tog:${ch.id}`);

  const rows: InlineKeyboardButton[][] = [
    [toggleBtn, inlineButton(tr('btn_qa_check_group'), `qa:chk:${ch.id}`)],
    [
      inlineButton(tr('btn_qa_mode', { mode: triggerLabel }), `qa:md:${ch.id}`),
      inlineButton(tr('btn_qa_cooldown', { sec: cfg.qaCooldownSec }), `qa:cd:${ch.id}`),
    ],
    [
      inlineButton(tr('btn_qa_maxwords', { words: cfg.qaMaxAnswerWords }), `qa:mw:${ch.id}`),
      inlineButton(tr('btn_qa_scope', { scope: scopeLabel }), `qa:sc:${ch.id}`),
    ],
    [
      inlineButton(tr('btn_qa_prompt'), `qa:pr:${ch.id}`),
      inlineButton(tr('btn_qa_test'), `qa:tst:${ch.id}`),
    ],
    [inlineButton(tr('btn_qa_history'), `qa:h:${ch.id}:1`)],
    [inlineButton(tr('btn_back'), `ch:v:${ch.id}`)],
  ];

  return { text, keyboard: rows };
}

export function renderChannelQaHistory(
  ch: Channel,
  page: PageResult<QaInteraction>,
  tr: Translator,
): ScreenView {
  const title = tr('qa_history_title', { title: ch.title });
  const summary = tr('qa_history_summary', {
    total: page.total,
    page: page.page,
    totalPages: page.totalPages,
  });

  const lines: string[] = [title, summary];
  if (page.items.length === 0) {
    lines.push('', tr('qa_history_empty'));
  } else {
    lines.push('');
    for (const item of page.items) {
      const badge = qaStatusBadge(item.status);
      const who = escapeHtml(item.askerName ?? `User ${item.askerUserId}`);
      const qPreview = escapeHtml(item.questionText.replace(/\s+/g, ' ').slice(0, 90));
      const meta = item.aiModelId
        ? ` · <code>${escapeHtml(item.aiModelId)}</code> (${item.latencyMs}ms)`
        : '';
      lines.push(`${badge} <b>${who}</b>${meta}\n   ❓ ${qPreview}`);
      if (item.errorMessage && item.status !== 'answered') {
        lines.push(`   <i>⚠️ ${escapeHtml(item.errorMessage.slice(0, 120))}</i>`);
      } else if (item.answerHtml) {
        const plainAns = item.answerHtml
          .replace(/<[^>]+>/g, '')
          .replace(/\s+/g, ' ')
          .slice(0, 110);
        lines.push(`   💬 ${escapeHtml(plainAns)}`);
      }
    }
  }

  const rows: InlineKeyboardButton[][] = [];
  const nav = paginationRow(
    page.page,
    page.totalPages,
    (p) => `qa:h:${ch.id}:${p}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back'), `qa:v:${ch.id}`)]);

  return { text: lines.join('\n').slice(0, 4000), keyboard: rows };
}

export function renderQaDryRunResult(ch: Channel, res: QaDryRunResult, tr: Translator): ScreenView {
  const title = tr('qa_test_result_title', { title: ch.title });
  const meta = tr('qa_test_result_meta', {
    postTitle: res.postTitle.slice(0, 120),
    question: res.question.slice(0, 180),
    provider: res.providerName,
    model: res.model,
    latencyMs: res.latencyMs,
  });
  const text = `${title}\n\n${meta}${res.answerHtml}`.slice(0, 4000);
  return {
    text,
    keyboard: [
      [inlineButton(tr('btn_qa_test'), `qa:tst:${ch.id}`)],
      [inlineButton(tr('btn_back'), `qa:v:${ch.id}`)],
    ],
  };
}
