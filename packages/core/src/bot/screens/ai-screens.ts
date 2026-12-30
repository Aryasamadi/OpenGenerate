import type { InlineKeyboardButton } from '@grammyjs/types';
import { AI_PROVIDER_PRESETS, type AiModelRole } from '../../ai/types.js';
import type { Translator } from '../../i18n/index.js';
import type { AiBrowseModelsResult, AiHealthReport, AiModelTestResult } from '../../services/ai.js';
import type { Channel } from '../../storage/phase3-repositories.js';
import type { AiModel, AiProvider } from '../../storage/phase5-repositories.js';
import type { PageResult } from '../../storage/repositories.js';
import { escapeHtml } from '../../telegram/html.js';
import { inlineButton, paginationRow, type ScreenView } from '../panel.js';

function providerStatusIcon(p: AiProvider, nowSec: number): string {
  if (!p.isActive) return '⏸️';
  if (p.circuitOpenUntil !== null && p.circuitOpenUntil > nowSec) return '🔴';
  if (p.consecutiveFailures > 0) return '🟡';
  return '🟢';
}

function providerStatusLabel(p: AiProvider, nowSec: number, tr: Translator): string {
  if (!p.isActive) return tr('ai_status_paused');
  if (p.circuitOpenUntil !== null && p.circuitOpenUntil > nowSec)
    return tr('ai_status_circuit_open');
  if (p.consecutiveFailures > 0) return tr('ai_status_degraded');
  return tr('ai_status_healthy');
}

function roleIcon(role: AiModelRole): string {
  switch (role) {
    case 'default':
      return '⭐';
    case 'fast':
      return '⚡';
    case 'quality':
      return '💎';
    case 'qa':
      return '💬';
  }
}

function formatCtx(ctx: number | null): string {
  if (!ctx) return '—';
  if (ctx >= 1_000_000) return `${(ctx / 1_000_000).toFixed(ctx % 1_000_000 === 0 ? 0 : 1)}M`;
  if (ctx >= 1000) return `${Math.round(ctx / 1000)}k`;
  return String(ctx);
}

function formatUsdFromMicros(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(4)}`;
}

export function renderPublicProvidersList(
  page: PageResult<AiProvider>,
  nowSec: number,
  tr: Translator,
): ScreenView {
  const rows: InlineKeyboardButton[][] = [
    [inlineButton(tr('btn_ai_add'), 'ai:a:p'), inlineButton(tr('btn_ai_health'), 'ai:st')],
  ];

  for (const p of page.items) {
    const icon = providerStatusIcon(p, nowSec);
    rows.push([inlineButton(`${icon} [P${p.priority}] ${p.name.slice(0, 26)}`, `ai:v:${p.id}`)]);
  }

  const nav = paginationRow(
    page.page,
    page.totalPages,
    (pg) => `ai:pl:${pg}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back'), 'adm:home')]);

  const summary = tr('ai_list_summary', {
    total: page.total,
    page: page.page,
    totalPages: page.totalPages,
  });
  const empty = page.items.length === 0 ? `\n\n${tr('ai_pub_empty')}` : '';

  return { text: `${tr('ai_pub_title')}\n${summary}${empty}`, keyboard: rows };
}

export function renderChannelProvidersList(
  channel: Channel,
  allowPrivateAi: boolean,
  page: PageResult<AiProvider>,
  nowSec: number,
  tr: Translator,
): ScreenView {
  const modeLabel = channel.contentConfig.preferPrivateAi
    ? tr('ai_mode_private_first')
    : tr('ai_mode_public_only');

  const rows: InlineKeyboardButton[][] = [];
  if (allowPrivateAi) {
    rows.push([
      inlineButton(tr('btn_ai_add'), `ai:a:c:${channel.id}`),
      inlineButton(
        tr('btn_ai_toggle_prefer', {
          mode: channel.contentConfig.preferPrivateAi ? 'BYOK' : 'Public',
        }),
        `ai:pref:${channel.id}`,
      ),
    ]);
  }

  for (const p of page.items) {
    const icon = providerStatusIcon(p, nowSec);
    rows.push([inlineButton(`${icon} [P${p.priority}] ${p.name.slice(0, 26)}`, `ai:v:${p.id}`)]);
  }

  const nav = paginationRow(
    page.page,
    page.totalPages,
    (pg) => `ai:cl:${channel.id}:${pg}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back'), `ch:v:${channel.id}`)]);

  const title = tr('ai_ch_title', { title: channel.title });
  const summary = tr('ai_list_summary', {
    total: page.total,
    page: page.page,
    totalPages: page.totalPages,
  });
  const prefLine = `\n${tr('ai_ch_prefer_private', { mode: modeLabel })}`;
  const empty = page.items.length === 0 ? `\n\n${tr('ai_ch_empty')}` : '';
  const lockNotice = !allowPrivateAi ? tr('ai_ch_byok_locked') : '';

  return { text: `${title}\n${summary}${prefLine}${empty}${lockNotice}`, keyboard: rows };
}

export function renderProviderPresetPicker(
  scope: 'public' | 'channel',
  channelId: number | null,
  tr: Translator,
): ScreenView {
  const prefix = scope === 'public' ? 'ai:ap:p' : `ai:ap:c:${channelId}`;
  const backCb = scope === 'public' ? 'ai:pl:1' : `ai:cl:${channelId}:1`;

  const rows: InlineKeyboardButton[][] = [];
  for (let i = 0; i < AI_PROVIDER_PRESETS.length; i += 2) {
    const pair = AI_PROVIDER_PRESETS.slice(i, i + 2);
    rows.push(
      pair.map((preset) =>
        inlineButton(
          preset.askBaseUrl ? `🔧 ${preset.label}` : `⚡ ${preset.label}`,
          `${prefix}:${preset.code}`,
        ),
      ),
    );
  }
  rows.push([inlineButton(tr('btn_back'), backCb)]);

  return { text: tr('ai_preset_prompt'), keyboard: rows };
}

export function renderProviderDetail(
  p: AiProvider,
  modelCount: number,
  nowSec: number,
  tr: Translator,
  banner?: string,
): ScreenView {
  const status = providerStatusLabel(p, nowSec, tr);
  const apiKey = p.hasApiKey ? tr('src_creds_set') : tr('src_creds_none');
  const latency = p.lastLatencyMs !== null ? `${p.lastLatencyMs} ms` : '—';
  const scopeLabel = p.scope === 'public' ? 'Public' : `Channel #${p.channelId}`;

  let body = tr(
    'ai_detail_body',
    {
      name: p.name,
      adapter: p.adapter,
      scope: scopeLabel,
      priority: p.priority,
      baseUrl: p.baseUrl,
      status,
      apiKey,
      modelCount,
      latency,
    },
    ['status', 'apiKey'],
  );

  if (p.lastError) {
    body += tr('ai_error_box', { count: p.consecutiveFailures, error: p.lastError });
  }
  const text = banner ? `${banner}\n\n${body}` : body;

  const toggleBtn = p.isActive
    ? inlineButton(tr('btn_ai_pause'), `ai:g:${p.id}`)
    : inlineButton(tr('btn_ai_activate'), `ai:g:${p.id}`);
  const backCb = p.scope === 'public' ? 'ai:pl:1' : `ai:cl:${p.channelId}:1`;

  const rows: InlineKeyboardButton[][] = [
    [inlineButton(tr('btn_ai_browse_models'), `ai:br:${p.id}:1`)],
    [
      inlineButton(tr('btn_ai_enabled_models', { count: modelCount }), `ai:ml:${p.id}:1`),
      inlineButton(tr('btn_ai_manual_model'), `ai:ma:${p.id}`),
    ],
    [toggleBtn, inlineButton(tr('btn_ai_priority', { priority: p.priority }), `ai:pr:${p.id}`)],
    [
      inlineButton(tr('btn_ai_edit_baseurl'), `ai:bu:${p.id}`),
      inlineButton(tr('btn_ai_edit_key'), `ai:ak:${p.id}`),
    ],
  ];

  const utilRow: InlineKeyboardButton[] = [];
  if (p.consecutiveFailures > 0 || p.circuitOpenUntil !== null) {
    utilRow.push(inlineButton(tr('btn_ai_reset_circuit'), `ai:rc:${p.id}`));
  }
  utilRow.push(inlineButton(tr('btn_ai_delete'), `ai:d:${p.id}`));
  rows.push(utilRow);
  rows.push([inlineButton(tr('btn_back'), backCb)]);

  return { text, keyboard: rows };
}

/**
 * Interactive Paginated & Searchable Remote Model Explorer with auto-detected family filter chips.
 * Every button stays compact (<= 24 bytes callback_data) while supporting 300+ models cleanly.
 */
export function renderModelExplorer(
  res: AiBrowseModelsResult,
  tr: Translator,
  banner?: string,
): ScreenView {
  const pid = res.provider.id;
  const enabledSet = new Set(res.enabledModelIds);

  const header = tr('ai_explorer_title', { name: res.provider.name });
  const summary = tr('ai_explorer_summary', {
    totalCatalog: res.totalCatalog,
    matching: res.page.total,
    enabled: res.enabledModelIds.length,
    page: res.page.page,
    totalPages: res.page.totalPages,
  });
  let filterLine = '';
  if (res.query) filterLine += tr('ai_explorer_search_badge', { query: res.query });
  if (res.family) filterLine += tr('ai_explorer_family_badge', { family: res.family });
  const empty = res.page.items.length === 0 ? `\n\n${tr('ai_explorer_empty')}` : '';
  const body = `${header}\n${summary}${filterLine}${empty}`;
  const text = banner ? `${banner}\n\n${body}` : body;

  const rows: InlineKeyboardButton[][] = [];

  // Search & refresh toolbar
  const searchRow: InlineKeyboardButton[] = [inlineButton(tr('btn_ai_search'), `ai:bs:${pid}`)];
  if (res.query || res.family) {
    searchRow.push(inlineButton(tr('btn_ai_clear_filter'), `ai:bc:${pid}`));
  }
  searchRow.push(inlineButton(tr('btn_ai_refresh_catalog'), `ai:bx:${pid}`));
  rows.push(searchRow);

  // Dynamic family quick-filter chips (max 2 rows of 3–4 chips)
  if (res.families.length > 0) {
    const chips: InlineKeyboardButton[] = [
      inlineButton(res.family === null ? '• All •' : 'All', `ai:bf:${pid}:all`),
      ...res.families.map((fam, idx) =>
        inlineButton(
          res.family === fam.key ? `• ${fam.label} •` : `${fam.label} (${fam.count})`,
          `ai:bf:${pid}:${idx}`,
        ),
      ),
    ];
    for (let i = 0; i < chips.length; i += 3) {
      rows.push(chips.slice(i, i + 3));
    }
  }

  // Paginated remote models with instant toggle icons + context badge
  for (const m of res.page.items) {
    const enabled = enabledSet.has(m.id);
    const icon = enabled ? '✅' : '➕';
    const ctxBadge = m.contextWindow ? ` (${formatCtx(m.contextWindow)})` : '';
    const freeTag = m.isFree && !m.id.endsWith(':free') ? ' 🆓' : '';
    const label = `${icon} ${m.id.slice(0, 34)}${ctxBadge}${freeTag}`;
    rows.push([inlineButton(label, `ai:bt:${pid}:${m.catalogIndex}`)]);
  }

  // Pagination row
  const nav = paginationRow(
    res.page.page,
    res.page.totalPages,
    (pg) => `ai:br:${pid}:${pg}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);

  rows.push([
    inlineButton(
      tr('btn_ai_enabled_models', { count: res.enabledModelIds.length }),
      `ai:ml:${pid}:1`,
    ),
    inlineButton(tr('btn_ai_manual_model'), `ai:ma:${pid}`),
  ]);
  rows.push([inlineButton(tr('btn_back'), `ai:v:${pid}`)]);

  return { text, keyboard: rows };
}

export function renderEnabledModelsList(
  provider: AiProvider,
  page: PageResult<AiModel>,
  tr: Translator,
): ScreenView {
  const rows: InlineKeyboardButton[][] = [
    [
      inlineButton(tr('btn_ai_browse_models'), `ai:br:${provider.id}:1`),
      inlineButton(tr('btn_ai_manual_model'), `ai:ma:${provider.id}`),
    ],
  ];

  for (const m of page.items) {
    const health = m.consecutiveFailures > 0 ? '⚠️' : '🟢';
    rows.push([
      inlineButton(
        `${health} ${roleIcon(m.role)} ${m.modelId.slice(0, 30)} [P${m.priority}]`,
        `ai:mv:${m.id}`,
      ),
    ]);
  }

  const nav = paginationRow(
    page.page,
    page.totalPages,
    (pg) => `ai:ml:${provider.id}:${pg}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back'), `ai:v:${provider.id}`)]);

  const title = tr('ai_models_title', { name: provider.name });
  const summary = tr('ai_models_summary', {
    total: page.total,
    page: page.page,
    totalPages: page.totalPages,
  });
  const empty = page.items.length === 0 ? `\n\n${tr('ai_models_empty')}` : '';

  return { text: `${title}\n${summary}${empty}`, keyboard: rows };
}

export function renderModelDetail(
  model: AiModel,
  provider: AiProvider,
  tr: Translator,
  testResult?: AiModelTestResult,
): ScreenView {
  let body = tr('ai_model_detail_body', {
    displayName: model.displayName,
    modelId: model.modelId,
    provider: provider.name,
    adapter: provider.adapter,
    role: model.role,
    priority: model.priority,
    ctx: formatCtx(model.contextWindow),
    maxOut: model.maxOutputTokens,
  });

  if (testResult) {
    const box = testResult.ok
      ? tr('ai_test_ok', {
          latencyMs: testResult.latencyMs,
          pt: testResult.promptTokens ?? 0,
          ct: testResult.completionTokens ?? 0,
          reply: testResult.replyPreview ?? 'OK',
        })
      : tr('ai_test_fail', {
          latencyMs: testResult.latencyMs,
          error: testResult.error ?? 'Unknown error',
        });
    body = `${box}\n\n${body}`;
  } else if (model.lastError) {
    body += tr('ai_error_box', { count: model.consecutiveFailures, error: model.lastError });
  }

  return {
    text: body,
    keyboard: [
      [inlineButton(tr('btn_ai_test_model'), `ai:mt:${model.id}`)],
      [
        inlineButton(tr('btn_ai_model_role', { role: model.role }), `ai:mr:${model.id}`),
        inlineButton(
          tr('btn_ai_model_priority', { priority: model.priority }),
          `ai:mp:${model.id}`,
        ),
      ],
      [inlineButton(tr('btn_ai_model_delete'), `ai:md:${model.id}`)],
      [inlineButton(tr('btn_back'), `ai:ml:${provider.id}:1`)],
    ],
  };
}

export function renderProviderDeleteConfirm(p: AiProvider, tr: Translator): ScreenView {
  return {
    text: tr('ai_delete_confirm_prompt', { name: p.name }),
    keyboard: [
      [
        inlineButton(tr('btn_ai_delete_confirm'), `ai:dc:${p.id}`),
        inlineButton(tr('btn_cancel'), `ai:v:${p.id}`),
      ],
    ],
  };
}

export function renderAiHealthReport(report: AiHealthReport, tr: Translator): ScreenView {
  const usage = tr('ai_health_usage', {
    req24: report.usage24h.totalRequests,
    ok24: report.usage24h.okRequests,
    err24: report.usage24h.errorRequests,
    tok24: report.usage24h.promptTokens + report.usage24h.completionTokens,
    cost24: formatUsdFromMicros(report.usage24h.estimatedCostMicros),
    lat24: report.usage24h.avgLatencyMs,
    req7: report.usage7d.totalRequests,
    tok7: report.usage7d.promptTokens + report.usage7d.completionTokens,
    cost7: formatUsdFromMicros(report.usage7d.estimatedCostMicros),
  });

  let provBlock = tr('ai_health_no_providers');
  if (report.providers.length > 0) {
    const lines = report.providers.map(({ provider: p, activeModels, circuitState }) => {
      const icon =
        circuitState === 'healthy'
          ? '🟢'
          : circuitState === 'degraded'
            ? '🟡'
            : circuitState === 'circuit_open'
              ? '🔴'
              : '⏸️';
      const lat = p.lastLatencyMs !== null ? `${p.lastLatencyMs}ms` : '—';
      return `${icon} <b>${escapeHtml(p.name)}</b> (<code>${p.adapter}</code>) · ${activeModels} models · ${lat}`;
    });
    provBlock = `${tr('ai_health_providers_hdr')}\n${lines.join('\n')}`;
  }

  return {
    text: `${tr('ai_health_title')}\n\n${usage}${provBlock}`,
    keyboard: [
      [inlineButton(tr('btn_refresh'), 'ai:st')],
      [inlineButton(tr('btn_back'), 'ai:pl:1')],
    ],
  };
}
