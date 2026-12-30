import type { InlineKeyboardButton } from '@grammyjs/types';
import type { Locale, Translator } from '../../i18n/index.js';
import type { UserEntitlements } from '../../services/plans.js';
import type { EvaluatedPromo } from '../../services/promos.js';
import type { ReferralStats } from '../../services/referrals.js';
import type {
  OrderStatus,
  PaymentOrder,
  PaymentReceipt,
  Plan,
  PromoCode,
  ReceiptStatus,
  WalletEntry,
} from '../../storage/phase2-repositories.js';
import type { PageResult } from '../../storage/repositories.js';
import { escapeHtml } from '../../telegram/html.js';
import { inlineButton, paginationRow, type ScreenView } from '../panel.js';

export function planDisplayName(plan: Plan, locale: Locale): string {
  return locale === 'fa' ? plan.nameFa : plan.nameEn;
}

export function planDescription(plan: Plan, locale: Locale): string {
  return locale === 'fa' ? plan.descriptionFa : plan.descriptionEn;
}

function formatUtcDate(unixSec: number): string {
  return new Date(unixSec * 1000).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// User Billing Screens
// ---------------------------------------------------------------------------

export function renderPaySupport(tr: Translator): ScreenView {
  return {
    text: `${tr('paysupport_title')}\n\n${tr('paysupport_body')}`,
    keyboard: [
      [inlineButton(tr('btn_support'), 'sup:l:1'), inlineButton(tr('btn_subscription'), 'sub')],
      [inlineButton(tr('btn_back_home'), 'home')],
    ],
  };
}

export function renderSubscriptionHub(
  ent: UserEntitlements,
  balance: number,
  locale: Locale,
  tr: Translator,
  showReceipts: boolean,
): ScreenView {
  const expiry =
    ent.subscription?.expiresAt != null
      ? tr('sub_expiry_date', { date: formatUtcDate(ent.subscription.expiresAt) })
      : tr('sub_expiry_unlimited');

  const body = tr('sub_hub_body', {
    planName: planDisplayName(ent.plan, locale),
    expiry,
    balance,
    maxChannels: ent.plan.maxChannels,
    maxSources: ent.plan.maxSourcesPerChannel,
    usedAi: ent.usageToday.aiRequests,
    limitAi: ent.plan.dailyAiRequests,
    usedPosts: ent.usageToday.postsPublished,
    limitPosts: ent.plan.dailyPosts,
    privateAi: ent.plan.allowPrivateAi ? tr('yes_badge') : tr('no_badge'),
    qa: ent.plan.allowDiscussionQa ? tr('yes_badge') : tr('no_badge'),
  });

  const rows: InlineKeyboardButton[][] = [
    [
      inlineButton(tr('btn_browse_plans'), 'bil:plans'),
      inlineButton(tr('btn_wallet'), 'bil:wal:1'),
    ],
    showReceipts
      ? [
          inlineButton(tr('btn_referrals'), 'bil:ref'),
          inlineButton(tr('btn_my_receipts'), 'bil:rcpt:1'),
        ]
      : [inlineButton(tr('btn_referrals'), 'bil:ref')],
    [inlineButton(tr('btn_back_home'), 'home')],
  ];

  return { text: `${tr('sub_hub_title')}\n\n${body}`, keyboard: rows };
}

export function renderPlansList(plans: Plan[], locale: Locale, tr: Translator): ScreenView {
  const rows: InlineKeyboardButton[][] = plans.map((p) => {
    const price =
      p.priceStars <= 0
        ? tr('plan_price_free')
        : tr('plan_price_stars', { price: p.priceStars, days: p.durationDays });
    return [inlineButton(`📦 ${planDisplayName(p, locale)} · ${price}`, `bil:plan:${p.id}`)];
  });
  rows.push([inlineButton(tr('btn_back'), 'sub')]);
  return {
    text: `${tr('plans_list_title')}\n\n${tr('plans_list_body')}`,
    keyboard: rows,
  };
}

export function renderPlanDetail(
  plan: Plan,
  balance: number,
  locale: Locale,
  tr: Translator,
  opts: {
    promo?: EvaluatedPromo | null;
    manualReceiptsEnabled: boolean;
  },
): ScreenView {
  const priceLine =
    plan.priceStars <= 0
      ? tr('plan_price_free')
      : tr('plan_price_stars', { price: plan.priceStars, days: plan.durationDays });

  let text = tr('plan_detail_body', {
    name: planDisplayName(plan, locale),
    description: planDescription(plan, locale),
    priceLine,
    maxChannels: plan.maxChannels,
    maxSources: plan.maxSourcesPerChannel,
    dailyAi: plan.dailyAiRequests,
    dailyPosts: plan.dailyPosts,
    privateAi: tr('yes_badge'),
    qa: plan.allowDiscussionQa ? tr('yes_badge') : tr('no_badge'),
  });

  const finalAmount = opts.promo ? opts.promo.finalAmount : plan.priceStars;
  if (opts.promo) {
    text += `\n\n${tr('plan_promo_applied', {
      code: opts.promo.promo.code,
      discount: opts.promo.discountAmount,
      final: opts.promo.finalAmount,
    })}`;
  }

  const rows: InlineKeyboardButton[][] = [];
  if (plan.priceStars > 0) {
    rows.push([
      inlineButton(tr('btn_pay_stars', { amount: finalAmount }), `bil:pay:s:${plan.id}`),
      inlineButton(tr('btn_pay_wallet', { balance }), `bil:pay:w:${plan.id}`),
    ]);
    const secondaryRow: InlineKeyboardButton[] = [
      opts.promo
        ? inlineButton(tr('btn_clear_promo'), `bil:pcl:${plan.id}`)
        : inlineButton(tr('btn_apply_promo'), `bil:prm:${plan.id}`),
    ];
    if (opts.manualReceiptsEnabled) {
      secondaryRow.push(inlineButton(tr('btn_manual_payment'), `bil:mpay:${plan.id}`));
    }
    rows.push(secondaryRow);
  }
  rows.push([inlineButton(tr('btn_back'), 'bil:plans')]);
  return { text, keyboard: rows };
}

/** Manual payment screen displaying the admin's custom payment text (or clean summary) + "Send Receipt" button. */
export function renderManualPaymentScreen(opts: {
  plan: Plan;
  amount: number;
  instructions: string;
  locale: Locale;
  tr: Translator;
}): ScreenView {
  const planName = planDisplayName(opts.plan, opts.locale);
  const resolvedInstructions = opts.instructions
    .trim()
    .replace(/\{amount\}/g, String(opts.amount))
    .replace(/\{plan\}/g, planName);

  const lines: string[] = [
    opts.tr('manual_pay_title', { planName }),
    '',
    opts.tr('manual_pay_amount_line', { amount: opts.amount }),
  ];
  if (resolvedInstructions) {
    lines.push('', `<blockquote>${escapeHtml(resolvedInstructions)}</blockquote>`);
  }
  lines.push('', opts.tr('manual_pay_footer_hint'));

  return {
    text: lines.join('\n'),
    keyboard: [
      [inlineButton(opts.tr('btn_send_receipt'), `bil:subr:${opts.plan.id}`)],
      [inlineButton(opts.tr('btn_back'), `bil:plan:${opts.plan.id}`)],
    ],
  };
}

export function renderWalletView(
  balance: number,
  history: PageResult<WalletEntry>,
  tr: Translator,
  manualReceiptsEnabled: boolean,
): ScreenView {
  const lines =
    history.items.length === 0
      ? tr('wallet_history_empty')
      : history.items
          .map((e) => {
            const sign = e.delta > 0 ? `+${e.delta}` : String(e.delta);
            const note = e.note ? ` — ${escapeHtml(e.note.slice(0, 40))}` : '';
            return `• <code>${sign} ⭐</code> (${escapeHtml(e.kind)}) → <code>${e.balanceAfter} ⭐</code>${note}`;
          })
          .join('\n');

  // Strictly binary (2 buttons per row)
  const rows: InlineKeyboardButton[][] = [
    [inlineButton('⭐ +100', 'bil:top:100'), inlineButton('⭐ +250', 'bil:top:250')],
    [inlineButton('⭐ +500', 'bil:top:500'), inlineButton(tr('btn_topup_custom'), 'bil:topc')],
  ];
  if (manualReceiptsEnabled) {
    rows.push([inlineButton(tr('btn_send_receipt'), 'bil:subr:0')]);
  }
  const nav = paginationRow(
    history.page,
    history.totalPages,
    (p) => `bil:wal:${p}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back'), 'sub')]);

  return {
    text: `${tr('wallet_title')}\n\n${tr('wallet_body', { balance })}\n\n${lines}`,
    keyboard: rows,
  };
}

export function renderReferralView(
  stats: ReferralStats,
  botUsername: string | null,
  tr: Translator,
): ScreenView {
  const link = botUsername
    ? `https://t.me/${botUsername}?start=ref_${stats.code}`
    : `/start ref_${stats.code}`;
  return {
    text: `${tr('referral_title')}\n\n${tr('referral_body', {
      code: stats.code,
      link,
      invited: stats.invitedCount,
      rewarded: stats.rewardedCount,
      earned: stats.totalEarned,
      fixed: stats.config.fixedBonus,
      percent: stats.config.rewardPercent,
      minOrder: stats.config.minOrderAmount,
    })}`,
    keyboard: [[inlineButton(tr('btn_back'), 'sub')]],
  };
}

export function renderUserReceiptsList(
  page: PageResult<PaymentReceipt>,
  tr: Translator,
): ScreenView {
  const body =
    page.items.length === 0
      ? tr('receipts_user_empty')
      : page.items
          .map((r) => {
            const icon = r.status === 'approved' ? '✅' : r.status === 'rejected' ? '❌' : '⏳';
            const note = r.reviewNote ? ` (${escapeHtml(r.reviewNote)})` : '';
            return `${icon} <code>#${r.id}</code> · <code>${r.amount} ⭐</code> · <b>${r.status}</b>${note}`;
          })
          .join('\n');

  const rows: InlineKeyboardButton[][] = [];
  const nav = paginationRow(
    page.page,
    page.totalPages,
    (p) => `bil:rcpt:${p}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back'), 'sub')]);
  return { text: `${tr('receipts_user_title')}\n\n${body}`, keyboard: rows };
}

// ---------------------------------------------------------------------------
// Super Admin Billing Screens
// ---------------------------------------------------------------------------

export function renderAdminBillingHome(
  data: {
    activeSubs: number;
    paidCount: number;
    paidTotal: number;
    refundedCount: number;
    pendingReceipts: number;
    manualEnabled: boolean;
  },
  tr: Translator,
): ScreenView {
  const manualStatus = data.manualEnabled ? tr('status_on') : tr('status_off');
  const body = tr(
    'admin_billing_body',
    {
      activeSubs: data.activeSubs,
      paidCount: data.paidCount,
      paidTotal: data.paidTotal,
      refundedCount: data.refundedCount,
      pendingReceipts: data.pendingReceipts,
      manualStatus,
    },
    ['manualStatus'],
  );

  return {
    text: `${tr('admin_billing_title')}\n\n${body}`,
    keyboard: [
      [
        inlineButton(tr('btn_admin_free_plan'), 'adm:fp'),
        inlineButton(tr('btn_admin_plans'), 'adm:pl'),
      ],
      [
        inlineButton(tr('btn_admin_promos'), 'adm:prl:1'),
        inlineButton(tr('btn_admin_orders'), 'adm:orl:p:1'),
      ],
      [
        inlineButton(tr('btn_admin_receipts'), 'adm:rcl:p:1'),
        inlineButton(
          tr('btn_admin_toggle_manual', {
            state: data.manualEnabled ? tr('yes_badge') : tr('no_badge'),
          }),
          'adm:rcm',
        ),
      ],
      [
        inlineButton(tr('btn_admin_manual_text_fa'), 'adm:rcif'),
        inlineButton(tr('btn_admin_manual_text_en'), 'adm:rcie'),
      ],
      [inlineButton(tr('btn_back'), 'adm:home')],
    ],
  };
}

export function renderAdminPlansList(plans: Plan[], locale: Locale, tr: Translator): ScreenView {
  const rows: InlineKeyboardButton[][] = [[inlineButton(tr('btn_admin_new_plan'), 'adm:pa')]];
  for (const p of plans) {
    const icon = p.isActive ? '🟢' : '🔴';
    const durLabel = p.durationDays === 0 ? '∞' : `${p.durationDays}d`;
    rows.push([
      inlineButton(
        `${icon} ${planDisplayName(p, locale)} (${p.priceStars} ⭐ / ${durLabel})`,
        `adm:pv:${p.id}`,
      ),
    ]);
  }
  rows.push([inlineButton(tr('btn_back'), 'adm:bil')]);
  return { text: tr('admin_plans_title'), keyboard: rows };
}

export function renderAdminPlanDetail(plan: Plan, locale: Locale, tr: Translator): ScreenView {
  const priceLine =
    plan.priceStars <= 0
      ? tr('plan_price_free')
      : tr('plan_price_stars', { price: plan.priceStars, days: plan.durationDays });
  const statusLine = tr(
    'admin_plan_status_line',
    {
      status: plan.isActive ? tr('status_on') : tr('status_off'),
      duration:
        plan.durationDays === 0
          ? tr('admin_plan_unlimited_days')
          : tr('admin_plan_days_val', { days: plan.durationDays }),
    },
    ['status'],
  );
  const body = tr('plan_detail_body', {
    name: `${planDisplayName(plan, locale)} (${plan.slug})`,
    description: planDescription(plan, locale),
    priceLine,
    maxChannels: plan.maxChannels,
    maxSources: plan.maxSourcesPerChannel,
    dailyAi: plan.dailyAiRequests,
    dailyPosts: plan.dailyPosts,
    privateAi: tr('yes_badge'),
    qa: plan.allowDiscussionQa ? tr('yes_badge') : tr('no_badge'),
  });
  const text = `${body}\n${statusLine}`;
  const durVal = plan.durationDays === 0 ? '∞' : `${plan.durationDays}d`;
  return {
    text,
    keyboard: [
      [
        inlineButton(
          `${plan.isActive ? '🔴' : '🟢'} ${tr('btn_admin_toggle_plan')}`,
          `adm:pt:${plan.id}`,
        ),
        inlineButton(
          tr('btn_pf_qa', { state: plan.allowDiscussionQa ? tr('yes_badge') : tr('no_badge') }),
          `adm:pft:${plan.id}:qa`,
        ),
      ],
      [
        inlineButton(tr('btn_pf_duration', { val: durVal }), `adm:pf:${plan.id}:dur`),
        inlineButton(tr('btn_pf_channels', { val: plan.maxChannels }), `adm:pf:${plan.id}:ch`),
      ],
      [
        inlineButton(
          tr('btn_pf_sources', { val: plan.maxSourcesPerChannel }),
          `adm:pf:${plan.id}:src`,
        ),
        inlineButton(tr('btn_pf_posts', { val: plan.dailyPosts }), `adm:pf:${plan.id}:pub`),
      ],
      [
        inlineButton(tr('btn_pf_ai', { val: plan.dailyAiRequests }), `adm:pf:${plan.id}:ai`),
        inlineButton(tr('btn_pf_price', { val: plan.priceStars }), `adm:pf:${plan.id}:prc`),
      ],
      [inlineButton(tr('btn_back'), 'adm:pl')],
    ],
  };
}

export function renderAdminPromosList(page: PageResult<PromoCode>, tr: Translator): ScreenView {
  const rows: InlineKeyboardButton[][] = [[inlineButton(tr('btn_admin_new_promo'), 'adm:pra')]];
  for (const p of page.items) {
    const icon = p.isActive ? '🟢' : '🔴';
    const val = p.discountType === 'percent' ? `${p.discountValue}%` : `${p.discountValue} ⭐`;
    const uses = p.maxUses === null ? `${p.usedCount}/∞` : `${p.usedCount}/${p.maxUses}`;
    rows.push([inlineButton(`${icon} ${p.code} (${val} · ${uses})`, `adm:prt:${p.id}`)]);
  }
  const nav = paginationRow(
    page.page,
    page.totalPages,
    (p) => `adm:prl:${p}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back'), 'adm:bil')]);
  const empty = page.items.length === 0 ? `\n\n${tr('admin_promos_empty')}` : '';
  return { text: `${tr('admin_promos_title')}${empty}`, keyboard: rows };
}

export function decodeOrderFilter(code: string | undefined): 'all' | OrderStatus {
  switch (code) {
    case 'r':
      return 'refunded';
    case 'n':
      return 'pending';
    case 'x':
      return 'all';
    default:
      return 'paid';
  }
}

export function encodeOrderFilter(f: 'all' | OrderStatus): string {
  switch (f) {
    case 'refunded':
      return 'r';
    case 'pending':
      return 'n';
    case 'all':
      return 'x';
    default:
      return 'p';
  }
}

export function renderAdminOrdersList(
  filter: 'all' | OrderStatus,
  page: PageResult<PaymentOrder>,
  tr: Translator,
): ScreenView {
  const fCode = encodeOrderFilter(filter);
  const flt = (f: 'all' | OrderStatus, label: string, code: string) =>
    inlineButton(filter === f ? `• ${label} •` : label, `adm:orl:${code}:1`);

  // Strictly binary (max 2 buttons per row)
  const rows: InlineKeyboardButton[][] = [
    [flt('paid', tr('order_filter_paid'), 'p'), flt('refunded', tr('order_filter_refunded'), 'r')],
    [flt('all', tr('btn_filter_all'), 'x')],
  ];
  for (const o of page.items) {
    const icon = o.status === 'paid' ? '✅' : o.status === 'refunded' ? '↩️' : '⏳';
    rows.push([
      inlineButton(
        `${icon} #${o.id} [u:${o.userId}] ${o.finalAmount} ⭐ (${o.method})`,
        `adm:orv:${o.id}`,
      ),
    ]);
  }
  const nav = paginationRow(
    page.page,
    page.totalPages,
    (p) => `adm:orl:${fCode}:${p}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back'), 'adm:bil')]);
  const empty = page.items.length === 0 ? `\n\n${tr('admin_orders_empty')}` : '';
  return { text: `${tr('admin_orders_title')}${empty}`, keyboard: rows };
}

export function renderAdminOrderDetail(order: PaymentOrder, tr: Translator): ScreenView {
  const text = tr('admin_order_detail', {
    id: order.id,
    status: order.status,
    userId: order.userId,
    kind: order.kind,
    method: order.method,
    finalAmount: order.finalAmount,
    originalAmount: order.originalAmount,
    discountAmount: order.discountAmount,
    chargeId: order.telegramPaymentChargeId ?? '—',
  });
  const rows: InlineKeyboardButton[][] = [];
  if (order.status === 'paid' && order.finalAmount > 0) {
    const refundRow: InlineKeyboardButton[] = [
      inlineButton(tr('btn_refund_wallet'), `adm:orw:${order.id}`),
    ];
    if (order.method === 'stars' && order.telegramPaymentChargeId) {
      refundRow.push(inlineButton(tr('btn_refund_stars'), `adm:ors:${order.id}`));
    }
    rows.push(refundRow);
  }
  rows.push([
    inlineButton(tr('btn_admin_inspect_owner'), `adm:uv:${order.userId}`),
    inlineButton(tr('btn_back'), 'adm:orl:p:1'),
  ]);
  return { text, keyboard: rows };
}

export function decodeReceiptFilter(code: string | undefined): 'all' | ReceiptStatus {
  switch (code) {
    case 'a':
      return 'approved';
    case 'r':
      return 'rejected';
    case 'x':
      return 'all';
    default:
      return 'pending';
  }
}

export function encodeReceiptFilter(f: 'all' | ReceiptStatus): string {
  switch (f) {
    case 'approved':
      return 'a';
    case 'rejected':
      return 'r';
    case 'all':
      return 'x';
    default:
      return 'p';
  }
}

export function renderAdminReceiptsList(
  filter: 'all' | ReceiptStatus,
  page: PageResult<PaymentReceipt>,
  tr: Translator,
): ScreenView {
  const fCode = encodeReceiptFilter(filter);
  const flt = (f: 'all' | ReceiptStatus, label: string, code: string) =>
    inlineButton(filter === f ? `• ${label} •` : label, `adm:rcl:${code}:1`);

  // Strictly binary (max 2 buttons per row)
  const rows: InlineKeyboardButton[][] = [
    [
      flt('pending', tr('receipt_filter_pending'), 'p'),
      flt('approved', tr('receipt_filter_approved'), 'a'),
    ],
    [flt('rejected', tr('receipt_filter_rejected'), 'r'), flt('all', tr('btn_filter_all'), 'x')],
  ];
  for (const r of page.items) {
    const icon = r.status === 'approved' ? '✅' : r.status === 'rejected' ? '❌' : '⏳';
    rows.push([inlineButton(`${icon} #${r.id} [u:${r.userId}] ${r.amount} ⭐`, `adm:rcv:${r.id}`)]);
  }
  const nav = paginationRow(
    page.page,
    page.totalPages,
    (p) => `adm:rcl:${fCode}:${p}`,
    tr('btn_prev'),
    tr('btn_next'),
  );
  if (nav.length > 0) rows.push(nav);
  rows.push([inlineButton(tr('btn_back'), 'adm:bil')]);
  const empty = page.items.length === 0 ? `\n\n${tr('admin_receipts_empty')}` : '';
  return { text: `${tr('admin_receipts_title')}${empty}`, keyboard: rows };
}

export function renderAdminReceiptDetail(
  receipt: PaymentReceipt,
  targetLabel: string,
  tr: Translator,
): ScreenView {
  const text = tr('admin_receipt_detail', {
    id: receipt.id,
    status: receipt.status,
    userId: receipt.userId,
    target: targetLabel,
    amount: receipt.amount,
    reference: receipt.referenceText,
    note: receipt.reviewNote ?? '—',
  });
  const rows: InlineKeyboardButton[][] = [];
  if (receipt.fileId) {
    rows.push([inlineButton(tr('btn_receipt_view_media'), `adm:rcimg:${receipt.id}`)]);
  }
  if (receipt.status === 'pending') {
    rows.push([
      inlineButton(tr('btn_receipt_approve'), `adm:rca:${receipt.id}`),
      inlineButton(tr('btn_receipt_reject'), `adm:rcx:${receipt.id}`),
    ]);
  }
  rows.push([
    inlineButton(tr('btn_admin_inspect_owner'), `adm:uv:${receipt.userId}`),
    inlineButton(tr('btn_back'), 'adm:rcl:p:1'),
  ]);
  return { text, keyboard: rows };
}
