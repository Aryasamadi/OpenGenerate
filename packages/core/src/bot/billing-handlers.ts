import type { Message } from '@grammyjs/types';
import { createTranslator, type Locale, resolveLocale, type Translator } from '../i18n/index.js';
import type { Clock, KvStore, Logger } from '../ports.js';
import type { BillingService } from '../services/billing.js';
import { DomainError } from '../services/errors.js';
import type { PlanService } from '../services/plans.js';
import type { EvaluatedPromo, PromoService } from '../services/promos.js';
import type { ReferralService } from '../services/referrals.js';
import type { UiTextService } from '../services/ui-texts.js';
import type { WalletService } from '../services/wallet.js';
import type { Plan } from '../storage/phase2-repositories.js';
import type { User, UserRepository } from '../storage/repositories.js';
import type { BotApi } from '../telegram/api.js';
import type { DialogState, DialogStore } from './dialog.js';
import type { ScreenView } from './panel.js';
import { renderAdminUserDetail } from './screens/admin-screens.js';
import {
  decodeOrderFilter,
  decodeReceiptFilter,
  planDisplayName,
  renderAdminBillingHome,
  renderAdminOrderDetail,
  renderAdminOrdersList,
  renderAdminPlanDetail,
  renderAdminPlansList,
  renderAdminPromosList,
  renderAdminReceiptDetail,
  renderAdminReceiptsList,
  renderPlanDetail,
  renderPlansList,
  renderReferralView,
  renderSubscriptionHub,
  renderUserReceiptsList,
  renderWalletView,
} from './screens/billing-screens.js';
import { renderNotice, renderPrompt } from './screens/user-screens.js';

export interface BillingHandlerDeps {
  api: BotApi;
  users: UserRepository;
  kv: KvStore;
  clock: Clock;
  logger: Logger;
  dialogs: DialogStore;
  plans: PlanService;
  wallet: WalletService;
  promos: PromoService;
  referrals: ReferralService;
  billing: BillingService;
  uiTexts: UiTextService;
}

const PROMO_SEL_TTL = 900;

export class BillingBotHandlers {
  private botUsernameCache: string | null | undefined = undefined;

  constructor(private readonly deps: BillingHandlerDeps) {}

  private promoKey(userId: number, planId: number): string {
    return `promo_sel:${userId}:${planId}`;
  }

  async renderHub(user: User, locale: Locale, tr: Translator): Promise<ScreenView> {
    const [ent, balance, manualCfg, userReceipts] = await Promise.all([
      this.deps.plans.getUserEntitlements(user.id),
      this.deps.wallet.getBalance(user.id),
      this.deps.billing.getManualReceiptsConfig(),
      this.deps.billing.listUserReceipts(user.id, 1, 1),
    ]);
    return renderSubscriptionHub(
      ent,
      balance,
      locale,
      tr,
      manualCfg.enabled || userReceipts.total > 0,
    );
  }

  async renderPlanDetailView(
    user: User,
    planId: number,
    locale: Locale,
    tr: Translator,
  ): Promise<ScreenView> {
    const [plan, balance, manualCfg, savedPromoCode] = await Promise.all([
      this.deps.plans.getPlan(planId),
      this.deps.wallet.getBalance(user.id),
      this.deps.billing.getManualReceiptsConfig(),
      this.deps.kv.get<string>(this.promoKey(user.id, planId)),
    ]);

    let evaluated: EvaluatedPromo | null = null;
    if (savedPromoCode && plan.priceStars > 0) {
      try {
        evaluated = await this.deps.promos.evaluateForUser(
          savedPromoCode,
          user.id,
          plan.id,
          plan.priceStars,
        );
      } catch {
        await this.deps.kv.delete(this.promoKey(user.id, planId));
      }
    }

    return renderPlanDetail(plan, balance, locale, tr, {
      promo: evaluated,
      manualReceiptsEnabled: manualCfg.enabled,
    });
  }

  async handleUserBillingCallback(
    user: User,
    chatId: number,
    parts: string[],
    locale: Locale,
    tr: Translator,
  ): Promise<{ view: ScreenView; toast?: string; alert?: boolean }> {
    const action = parts[1];
    switch (action) {
      case 'plans': {
        const list = await this.deps.plans.listPublicPlans();
        return { view: renderPlansList(list, locale, tr) };
      }
      case 'plan': {
        const planId = parsePosInt(parts[2], 0);
        return { view: await this.renderPlanDetailView(user, planId, locale, tr) };
      }
      case 'prm': {
        const planId = parsePosInt(parts[2], 0);
        await this.deps.plans.getPlan(planId);
        await this.deps.dialogs.set(user.id, { kind: 'billing_promo', planId });
        return { view: renderPrompt(tr('promo_prompt'), tr, `bil:plan:${planId}`) };
      }
      case 'pcl': {
        const planId = parsePosInt(parts[2], 0);
        await this.deps.kv.delete(this.promoKey(user.id, planId));
        return { view: await this.renderPlanDetailView(user, planId, locale, tr) };
      }
      case 'pay': {
        const mode = parts[2]; // 's' (stars) | 'w' (wallet)
        const planId = parsePosInt(parts[3], 0);
        const promoCode = await this.deps.kv.get<string>(this.promoKey(user.id, planId));

        if (mode === 'w') {
          const out = await this.deps.billing.purchasePlanWithWallet(user.id, planId, promoCode);
          await this.deps.kv.delete(this.promoKey(user.id, planId));
          if (out.referralReward) {
            await this.notifyReferrer(
              out.referralReward.referrerId,
              out.referralReward.rewardAmount,
            );
          }
          const plan = await this.deps.plans.getPlan(planId);
          return {
            view: await this.renderHub(user, locale, tr),
            toast: stripHtml(
              tr('payment_success_plan', { planName: planDisplayName(plan, locale) }),
            ),
          };
        }

        const checkout = await this.deps.billing.createStarsPlanCheckout(
          user.id,
          chatId,
          planId,
          promoCode,
          locale,
        );
        await this.deps.kv.delete(this.promoKey(user.id, planId));
        if (checkout.activatedImmediately) {
          return {
            view: await this.renderHub(user, locale, tr),
            toast: stripHtml(
              tr('payment_success_plan', { planName: planDisplayName(checkout.plan, locale) }),
            ),
          };
        }
        return {
          view: await this.renderPlanDetailView(user, planId, locale, tr),
          toast: tr('payment_invoice_sent'),
        };
      }
      case 'wal': {
        const page = parsePosInt(parts[2], 1);
        const [balance, history, manualCfg] = await Promise.all([
          this.deps.wallet.getBalance(user.id),
          this.deps.wallet.listHistory(user.id, page),
          this.deps.billing.getManualReceiptsConfig(),
        ]);
        return { view: renderWalletView(balance, history, tr, manualCfg.enabled) };
      }
      case 'top': {
        const amount = parsePosInt(parts[2], 0);
        await this.deps.billing.createStarsWalletTopup(user.id, chatId, amount, locale);
        const [balance, history, manualCfg] = await Promise.all([
          this.deps.wallet.getBalance(user.id),
          this.deps.wallet.listHistory(user.id, 1),
          this.deps.billing.getManualReceiptsConfig(),
        ]);
        return {
          view: renderWalletView(balance, history, tr, manualCfg.enabled),
          toast: tr('payment_invoice_sent'),
        };
      }
      case 'topc': {
        await this.deps.dialogs.set(user.id, { kind: 'billing_topup_custom' });
        return { view: renderPrompt(tr('wallet_topup_prompt'), tr, 'bil:wal:1') };
      }
      case 'ref': {
        const [stats, botUsername] = await Promise.all([
          this.deps.referrals.getStats(user.id),
          this.getBotUsername(),
        ]);
        return { view: renderReferralView(stats, botUsername, tr) };
      }
      case 'rcpt': {
        const page = parsePosInt(parts[2], 1);
        const list = await this.deps.billing.listUserReceipts(user.id, page);
        return { view: renderUserReceiptsList(list, tr) };
      }
      case 'subr': {
        const manualCfg = await this.deps.billing.getManualReceiptsConfig();
        if (!manualCfg.enabled) {
          throw new DomainError('FORBIDDEN', 'Manual payment receipts are disabled.');
        }
        const planId = parsePosInt(parts[2], 0);
        if (planId > 0) {
          const plan = await this.deps.plans.getPlan(planId);
          const promoCode = await this.deps.kv.get<string>(this.promoKey(user.id, planId));
          let amount = plan.priceStars;
          if (promoCode) {
            try {
              const ev = await this.deps.promos.evaluateForUser(
                promoCode,
                user.id,
                plan.id,
                plan.priceStars,
              );
              amount = ev.finalAmount;
            } catch {
              // ignore stale promo
            }
          }
          await this.deps.dialogs.set(user.id, {
            kind: 'billing_receipt_submit',
            planId: plan.id,
            promoCode,
          });
          const instructions =
            locale === 'fa' ? manualCfg.instructionsFa : manualCfg.instructionsEn;
          return {
            view: renderPrompt(
              tr('receipt_prompt_submit', { amount, instructions }),
              tr,
              `bil:plan:${plan.id}`,
            ),
          };
        }
        await this.deps.dialogs.set(user.id, {
          kind: 'billing_receipt_submit',
          planId: null,
          promoCode: null,
        });
        return { view: renderPrompt(tr('receipt_prompt_topup_amount'), tr, 'bil:wal:1') };
      }
      default:
        return { view: await this.renderHub(user, locale, tr) };
    }
  }

  async handleAdminBillingCallback(
    admin: User,
    parts: string[],
    locale: Locale,
    tr: Translator,
  ): Promise<{ view: ScreenView; toast?: string; alert?: boolean } | null> {
    const action = parts[1];
    switch (action) {
      case 'bil':
        return { view: await this.buildAdminBillingHome(tr) };

      case 'rcm': {
        const cur = await this.deps.billing.getManualReceiptsConfig();
        await this.deps.billing.setManualReceiptsEnabled(admin.id, !cur.enabled);
        return {
          view: await this.buildAdminBillingHome(tr),
          toast: tr('admin_manual_toggled'),
        };
      }

      // --- Plans & Free Plan Configuration ---
      case 'fp': {
        const freePlan = await this.deps.plans.getFreePlan();
        if (!freePlan) {
          throw new DomainError('NOT_FOUND', 'Free plan not found.');
        }
        return { view: renderAdminPlanDetail(freePlan, locale, tr) };
      }
      case 'pl': {
        const list = await this.deps.plans.listAllPlans(admin.id);
        return { view: renderAdminPlansList(list, locale, tr) };
      }
      case 'pa': {
        await this.deps.dialogs.set(admin.id, { kind: 'admin_plan_create' });
        return { view: renderPrompt(tr('admin_plan_prompt_create'), tr, 'adm:pl') };
      }
      case 'pv': {
        const id = parsePosInt(parts[2], 0);
        const plan = await this.deps.plans.getPlan(id);
        return { view: renderAdminPlanDetail(plan, locale, tr) };
      }
      case 'pe': {
        const id = parsePosInt(parts[2], 0);
        await this.deps.plans.getPlan(id);
        await this.deps.dialogs.set(admin.id, { kind: 'admin_plan_edit', planId: id });
        return { view: renderPrompt(tr('admin_plan_prompt_price', { id }), tr, `adm:pv:${id}`) };
      }
      case 'pf': {
        const id = parsePosInt(parts[2], 0);
        const field = decodePlanNumericField(parts[3]);
        if (!field) throw new DomainError('VALIDATION', 'Unknown plan field.');
        const plan = await this.deps.plans.getPlan(id);
        await this.deps.dialogs.set(admin.id, { kind: 'admin_plan_field', planId: id, field });
        const meta = planFieldMeta(plan, field, tr);
        return {
          view: renderPrompt(
            tr('admin_plan_field_prompt', {
              field: meta.label,
              planName: planDisplayName(plan, locale),
              current: meta.current,
            }),
            tr,
            `adm:pv:${id}`,
          ),
        };
      }
      case 'pft': {
        const id = parsePosInt(parts[2], 0);
        const toggle = parts[3];
        const cur = await this.deps.plans.getPlan(id);
        const patch =
          toggle === 'pai'
            ? { allowPrivateAi: !cur.allowPrivateAi }
            : toggle === 'qa'
              ? { allowDiscussionQa: !cur.allowDiscussionQa }
              : null;
        if (!patch) throw new DomainError('VALIDATION', 'Unknown plan feature toggle.');
        const updated = await this.deps.plans.updatePlan(admin.id, id, patch);
        return { view: renderAdminPlanDetail(updated, locale, tr), toast: tr('admin_plan_saved') };
      }
      case 'pt': {
        const id = parsePosInt(parts[2], 0);
        const cur = await this.deps.plans.getPlan(id);
        const updated = await this.deps.plans.updatePlan(admin.id, id, { isActive: !cur.isActive });
        return { view: renderAdminPlanDetail(updated, locale, tr), toast: tr('admin_plan_saved') };
      }

      // --- Promo Codes ---
      case 'prl': {
        const page = parsePosInt(parts[2], 1);
        const list = await this.deps.promos.listPromos(admin.id, page);
        return { view: renderAdminPromosList(list, tr) };
      }
      case 'pra': {
        await this.deps.dialogs.set(admin.id, { kind: 'admin_promo_create' });
        return { view: renderPrompt(tr('admin_promo_prompt_create'), tr, 'adm:prl:1') };
      }
      case 'prt': {
        const id = parsePosInt(parts[2], 0);
        const cur = await this.deps.promos.getPromo(admin.id, id);
        await this.deps.promos.setActive(admin.id, id, !cur.isActive);
        const list = await this.deps.promos.listPromos(admin.id, 1);
        return { view: renderAdminPromosList(list, tr) };
      }

      // --- Orders & Refunds ---
      case 'orl': {
        const filter = decodeOrderFilter(parts[2]);
        const page = parsePosInt(parts[3], 1);
        const list = await this.deps.billing.listOrders(admin.id, filter, page);
        return { view: renderAdminOrdersList(filter, list, tr) };
      }
      case 'orv': {
        const id = parsePosInt(parts[2], 0);
        const order = await this.deps.billing.getOrderForAdmin(admin.id, id);
        return { view: renderAdminOrderDetail(order, tr) };
      }
      case 'orw': {
        const id = parsePosInt(parts[2], 0);
        const refunded = await this.deps.billing.refundOrder(admin.id, id, 'wallet');
        return { view: renderAdminOrderDetail(refunded, tr), toast: tr('admin_refund_done') };
      }
      case 'ors': {
        const id = parsePosInt(parts[2], 0);
        const refunded = await this.deps.billing.refundOrder(admin.id, id, 'stars');
        return { view: renderAdminOrderDetail(refunded, tr), toast: tr('admin_refund_done') };
      }

      // --- Manual Receipts ---
      case 'rcl': {
        const filter = decodeReceiptFilter(parts[2]);
        const page = parsePosInt(parts[3], 1);
        const list = await this.deps.billing.listAdminReceipts(admin.id, filter, page);
        return { view: renderAdminReceiptsList(filter, list, tr) };
      }
      case 'rcv': {
        const id = parsePosInt(parts[2], 0);
        const receipt = await this.deps.billing.getReceiptForAdmin(admin.id, id);
        const target = receipt.planId ? `Plan #${receipt.planId}` : 'Wallet Top-Up';
        return { view: renderAdminReceiptDetail(receipt, target, tr) };
      }
      case 'rca': {
        const id = parsePosInt(parts[2], 0);
        const out = await this.deps.billing.approveReceipt(admin.id, id);
        await this.notifyReceiptUser(out.receipt.userId, id, 'approved', out.receipt.amount, null);
        if (out.referralReward) {
          await this.notifyReferrer(out.referralReward.referrerId, out.referralReward.rewardAmount);
        }
        const target = out.receipt.planId ? `Plan #${out.receipt.planId}` : 'Wallet Top-Up';
        return {
          view: renderAdminReceiptDetail(out.receipt, target, tr),
          toast: tr('admin_receipt_approved_toast'),
        };
      }
      case 'rcx': {
        const id = parsePosInt(parts[2], 0);
        await this.deps.billing.getReceiptForAdmin(admin.id, id);
        await this.deps.dialogs.set(admin.id, { kind: 'admin_receipt_reject', receiptId: id });
        return {
          view: renderPrompt(tr('admin_receipt_reject_prompt', { id }), tr, `adm:rcv:${id}`),
        };
      }

      // --- User Wallet Adjustment ---
      case 'uw': {
        const uid = parsePosInt(parts[2], 0);
        await this.deps.dialogs.set(admin.id, { kind: 'admin_wallet_adjust', targetUserId: uid });
        return {
          view: renderPrompt(tr('admin_wallet_adjust_prompt', { id: uid }), tr, `adm:uv:${uid}`),
        };
      }

      default:
        return null;
    }
  }

  /** Returns a ScreenView if the dialog belongs to Phase 2 billing, or null otherwise. */
  async handleBillingDialogInput(
    user: User,
    chatId: number,
    message: Message,
    dialog: DialogState,
    locale: Locale,
    tr: Translator,
  ): Promise<ScreenView | null> {
    const text = (message.text ?? message.caption ?? '').trim();

    switch (dialog.kind) {
      case 'billing_promo': {
        const plan = await this.deps.plans.getPlan(dialog.planId);
        const evaluated = await this.deps.promos.evaluateForUser(
          text,
          user.id,
          plan.id,
          plan.priceStars,
        );
        await this.deps.kv.set(
          this.promoKey(user.id, plan.id),
          evaluated.promo.code,
          PROMO_SEL_TTL,
        );
        await this.deps.dialogs.clear(user.id);
        return this.renderPlanDetailView(user, plan.id, locale, tr);
      }

      case 'billing_topup_custom': {
        if (!/^\d+$/.test(text)) {
          throw new DomainError('VALIDATION', 'Please enter a whole number of Stars (e.g. 250).');
        }
        const amount = Number(text);
        await this.deps.billing.createStarsWalletTopup(user.id, chatId, amount, locale);
        await this.deps.dialogs.clear(user.id);
        return renderNotice(tr('payment_invoice_sent'), tr);
      }

      case 'billing_receipt_submit': {
        const photoFileId = message.photo?.length
          ? message.photo[message.photo.length - 1]!.file_id
          : (message.document?.file_id ?? null);

        let amount: number | undefined;
        let referenceText = text;
        if (dialog.planId === null) {
          const [amtStr, ...rest] = text.split('|').map((s) => s.trim());
          if (!amtStr || !/^\d+$/.test(amtStr) || rest.join('|').length < 3) {
            throw new DomainError(
              'VALIDATION',
              'Send AMOUNT | REFERENCE (for example: 250 | TX-99182).',
            );
          }
          amount = Number(amtStr);
          referenceText = rest.join(' | ');
        }

        const receipt = await this.deps.billing.submitReceipt(user.id, {
          planId: dialog.planId,
          promoCode: dialog.promoCode,
          amount,
          fileId: photoFileId,
          referenceText,
        });
        await this.deps.dialogs.clear(user.id);
        return renderNotice(tr('receipt_submitted_ok', { id: receipt.id }), tr);
      }

      case 'admin_wallet_adjust': {
        const [deltaStr, ...noteParts] = text.split('|').map((s) => s.trim());
        if (!deltaStr || !/^[+-]?\d+$/.test(deltaStr)) {
          throw new DomainError(
            'VALIDATION',
            'Send DELTA | NOTE (e.g. +100 | Bonus or -50 | Adjustment).',
          );
        }
        const delta = Number(deltaStr);
        const note = noteParts.join(' | ') || 'Admin adjustment';
        const entry = await this.deps.wallet.adminAdjust(user.id, dialog.targetUserId, delta, note);
        await this.deps.dialogs.clear(user.id);
        const target = (await this.deps.users.getById(dialog.targetUserId))!;
        return renderAdminUserDetail(target, tr, entry.balanceAfter);
      }

      case 'admin_plan_create': {
        const segs = text.split('|').map((s) => s.trim());
        if (segs.length < 11) {
          throw new DomainError(
            'VALIDATION',
            'Expected 11 fields separated by | (slug | Name EN | Name FA | price | days | maxCh | maxSrc | dailyAi | dailyPosts | privateAi | qa).',
          );
        }
        const created = await this.deps.plans.createPlan(user.id, {
          slug: segs[0]!,
          nameEn: segs[1]!,
          nameFa: segs[2]!,
          priceStars: parseNonNegInt(segs[3]!, 'priceStars'),
          durationDays: parseNonNegInt(segs[4]!, 'durationDays'),
          maxChannels: parseNonNegInt(segs[5]!, 'maxChannels'),
          maxSourcesPerChannel: parseNonNegInt(segs[6]!, 'maxSources'),
          dailyAiRequests: parseNonNegInt(segs[7]!, 'dailyAi'),
          dailyPosts: parseNonNegInt(segs[8]!, 'dailyPosts'),
          allowPrivateAi: segs[9] === '1',
          allowDiscussionQa: segs[10] === '1',
        });
        await this.deps.dialogs.clear(user.id);
        return renderAdminPlanDetail(created, locale, tr);
      }

      case 'admin_plan_edit': {
        const segs = text.split('|').map((s) => s.trim());
        if (segs.length < 5) {
          throw new DomainError(
            'VALIDATION',
            'Expected 5 numbers: priceStars | durationDays | maxChannels | dailyAi | dailyPosts',
          );
        }
        const updated = await this.deps.plans.updatePlan(user.id, dialog.planId, {
          priceStars: parseNonNegInt(segs[0]!, 'priceStars'),
          durationDays: parseNonNegInt(segs[1]!, 'durationDays'),
          maxChannels: parseNonNegInt(segs[2]!, 'maxChannels'),
          dailyAiRequests: parseNonNegInt(segs[3]!, 'dailyAi'),
          dailyPosts: parseNonNegInt(segs[4]!, 'dailyPosts'),
        });
        await this.deps.dialogs.clear(user.id);
        return renderAdminPlanDetail(updated, locale, tr);
      }

      case 'admin_plan_field': {
        const value = parseNonNegInt(text, dialog.field);
        const updated = await this.deps.plans.updatePlan(user.id, dialog.planId, {
          [dialog.field]: value,
        });
        await this.deps.dialogs.clear(user.id);
        return renderAdminPlanDetail(updated, locale, tr);
      }

      case 'admin_promo_create': {
        const segs = text.split('|').map((s) => s.trim());
        if (segs.length < 5) {
          throw new DomainError(
            'VALIDATION',
            'Expected 5 fields: CODE | percent|fixed | value | maxUses | validDays',
          );
        }
        const discountType =
          segs[1]?.toLowerCase() === 'fixed'
            ? 'fixed'
            : segs[1]?.toLowerCase() === 'percent'
              ? 'percent'
              : null;
        if (!discountType) {
          throw new DomainError('VALIDATION', 'Second field must be "percent" or "fixed".');
        }
        const value = parseNonNegInt(segs[2]!, 'value');
        const maxUsesRaw = parseNonNegInt(segs[3]!, 'maxUses');
        const validDaysRaw = parseNonNegInt(segs[4]!, 'validDays');
        await this.deps.promos.createPromo(user.id, {
          code: segs[0]!,
          discountType,
          discountValue: value,
          maxUses: maxUsesRaw === 0 ? null : maxUsesRaw,
          expiresAt: validDaysRaw === 0 ? null : this.deps.clock.now() + validDaysRaw * 86_400,
        });
        await this.deps.dialogs.clear(user.id);
        const list = await this.deps.promos.listPromos(user.id, 1);
        return renderAdminPromosList(list, tr);
      }

      case 'admin_receipt_reject': {
        const rejected = await this.deps.billing.rejectReceipt(user.id, dialog.receiptId, text);
        await this.deps.dialogs.clear(user.id);
        await this.notifyReceiptUser(
          rejected.userId,
          rejected.id,
          'rejected',
          rejected.amount,
          rejected.reviewNote,
        );
        const target = rejected.planId ? `Plan #${rejected.planId}` : 'Wallet Top-Up';
        return renderAdminReceiptDetail(rejected, target, tr);
      }

      default:
        return null;
    }
  }

  async notifyReferrer(referrerId: number, amount: number): Promise<void> {
    try {
      const refUser = await this.deps.users.getById(referrerId);
      if (!refUser || refUser.isBanned) return;
      const loc = resolveLocale(refUser.locale, refUser.languageCode);
      const ov = await this.deps.uiTexts.getOverridesMap(loc);
      const rtr = createTranslator(loc, ov);
      await this.deps.api.call('sendMessage', {
        chat_id: referrerId,
        text: rtr('referral_reward_notify', { amount }),
        parse_mode: 'HTML',
      });
    } catch (err) {
      this.deps.logger.warn('referral.notify_failed', {
        referrerId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async notifyReceiptUser(
    userId: number,
    receiptId: number,
    outcome: 'approved' | 'rejected',
    amount: number,
    reason: string | null,
  ): Promise<void> {
    try {
      const u = await this.deps.users.getById(userId);
      if (!u || u.isBanned) return;
      const loc = resolveLocale(u.locale, u.languageCode);
      const ov = await this.deps.uiTexts.getOverridesMap(loc);
      const utr = createTranslator(loc, ov);
      const text =
        outcome === 'approved'
          ? utr('receipt_user_approved_notify', { id: receiptId, amount })
          : utr('receipt_user_rejected_notify', { id: receiptId, reason: reason ?? '—' });
      await this.deps.api.call('sendMessage', { chat_id: userId, text, parse_mode: 'HTML' });
    } catch (err) {
      this.deps.logger.warn('receipt.notify_user_failed', {
        userId,
        receiptId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async buildAdminBillingHome(tr: Translator): Promise<ScreenView> {
    const [activeSubs, summary, manualCfg] = await Promise.all([
      this.deps.plans.countActiveSubscriptions(),
      this.deps.billing.summary(),
      this.deps.billing.getManualReceiptsConfig(),
    ]);
    return renderAdminBillingHome(
      {
        activeSubs,
        paidCount: summary.paidCount,
        paidTotal: summary.paidTotal,
        refundedCount: summary.refundedCount,
        pendingReceipts: summary.pendingReceipts,
        manualEnabled: manualCfg.enabled,
      },
      tr,
    );
  }

  private async getBotUsername(): Promise<string | null> {
    if (this.botUsernameCache !== undefined) return this.botUsernameCache;
    try {
      const me = await this.deps.api.call('getMe');
      this.botUsernameCache =
        me && typeof me === 'object' && 'username' in me ? (me.username ?? null) : null;
    } catch {
      this.botUsernameCache = null;
    }
    return this.botUsernameCache;
  }
}

function parsePosInt(raw: string | undefined, fallback: number): number {
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : fallback;
}

function parseNonNegInt(raw: string, label: string): number {
  if (!/^\d+$/.test(raw))
    throw new DomainError('VALIDATION', `${label} must be a non-negative integer.`);
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) throw new DomainError('VALIDATION', `${label} is out of range.`);
  return n;
}

function stripHtml(s: string): string {
  return s.replace(/<[^>]+>/g, '');
}

type PlanNumericField =
  | 'durationDays'
  | 'maxChannels'
  | 'maxSourcesPerChannel'
  | 'dailyPosts'
  | 'dailyAiRequests'
  | 'priceStars';

function decodePlanNumericField(code: string | undefined): PlanNumericField | null {
  switch (code) {
    case 'dur':
      return 'durationDays';
    case 'ch':
      return 'maxChannels';
    case 'src':
      return 'maxSourcesPerChannel';
    case 'pub':
      return 'dailyPosts';
    case 'ai':
      return 'dailyAiRequests';
    case 'prc':
      return 'priceStars';
    default:
      return null;
  }
}

function planFieldMeta(
  plan: Plan,
  field: PlanNumericField,
  tr: Translator,
): { label: string; current: number } {
  switch (field) {
    case 'durationDays':
      return { label: tr('pf_label_duration'), current: plan.durationDays };
    case 'maxChannels':
      return { label: tr('pf_label_channels'), current: plan.maxChannels };
    case 'maxSourcesPerChannel':
      return { label: tr('pf_label_sources'), current: plan.maxSourcesPerChannel };
    case 'dailyPosts':
      return { label: tr('pf_label_posts'), current: plan.dailyPosts };
    case 'dailyAiRequests':
      return { label: tr('pf_label_ai'), current: plan.dailyAiRequests };
    case 'priceStars':
      return { label: tr('pf_label_price'), current: plan.priceStars };
  }
}
