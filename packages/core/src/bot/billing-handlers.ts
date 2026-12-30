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
import { inlineButton, type ScreenView } from './panel.js';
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
  renderManualPaymentScreen,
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

type PlanWizardState = Extract<DialogState, { kind: 'admin_plan_wizard' }>;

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
        return {
          view: await this.renderPlanDetailView(user, planId, locale, tr),
          toast: tr('toast_promo_cleared'),
        };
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
      case 'mpay': {
        const manualCfg = await this.deps.billing.getManualReceiptsConfig();
        if (!manualCfg.enabled) {
          throw new DomainError('FORBIDDEN', 'Manual payment is currently disabled.');
        }
        const planId = parsePosInt(parts[2], 0);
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
        const instructions = locale === 'fa' ? manualCfg.instructionsFa : manualCfg.instructionsEn;
        return {
          view: renderManualPaymentScreen({ plan, amount, instructions, locale, tr }),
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
          const resolvedInstr = instructions
            .trim()
            .replace(/\{amount\}/g, String(amount))
            .replace(/\{plan\}/g, planDisplayName(plan, locale));
          return {
            view: renderPrompt(
              tr('receipt_prompt_submit', { amount, instructions: resolvedInstr || '—' }),
              tr,
              `bil:mpay:${plan.id}`,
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
        const next = await this.deps.billing.setManualReceiptsEnabled(admin.id, !cur.enabled);
        return {
          view: await this.buildAdminBillingHome(tr),
          toast: next.enabled ? tr('toast_manual_pay_on') : tr('toast_manual_pay_off'),
        };
      }

      case 'rcif':
      case 'rcie': {
        const targetLoc: Locale = action === 'rcif' ? 'fa' : 'en';
        const cfg = await this.deps.billing.getManualReceiptsConfig();
        const current =
          (targetLoc === 'fa' ? cfg.instructionsFa : cfg.instructionsEn).trim() ||
          tr('admin_manual_text_empty');
        await this.deps.dialogs.set(admin.id, {
          kind: 'admin_manual_pay_text',
          locale: targetLoc,
        });
        return {
          view: renderPrompt(
            tr('admin_manual_text_prompt', {
              lang: targetLoc === 'fa' ? 'فارسی' : 'English',
              current,
            }),
            tr,
            'adm:bil',
            [inlineButton(tr('btn_admin_manual_text_clear'), `adm:rcic:${targetLoc}`)],
          ),
        };
      }

      case 'rcic': {
        const targetLoc: Locale = parts[2] === 'en' ? 'en' : 'fa';
        await this.deps.billing.updateManualPaymentInstructions(
          admin.id,
          targetLoc === 'fa' ? { instructionsFa: '' } : { instructionsEn: '' },
        );
        await this.deps.dialogs.clear(admin.id);
        return {
          view: await this.buildAdminBillingHome(tr),
          toast: tr('toast_manual_text_cleared'),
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
        const state: PlanWizardState = { kind: 'admin_plan_wizard', step: 'nameFa', draft: {} };
        await this.deps.dialogs.set(admin.id, state);
        return { view: renderPlanWizardStep(state, tr) };
      }
      case 'paw': {
        const dialog = await this.deps.dialogs.get(admin.id);
        if (dialog?.kind !== 'admin_plan_wizard') {
          const list = await this.deps.plans.listAllPlans(admin.id);
          return {
            view: renderAdminPlansList(list, locale, tr),
            toast: tr('toast_wizard_expired'),
            alert: true,
          };
        }
        const fieldCode = parts[2] ?? '';
        const rawVal = parts[3] ?? '';
        return this.advancePlanWizard(admin, dialog, fieldCode, rawVal, locale, tr);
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
          toggle === 'qa'
            ? { allowDiscussionQa: !cur.allowDiscussionQa }
            : toggle === 'pai'
              ? { allowPrivateAi: true }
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
        return {
          view: renderAdminPromosList(list, tr),
          toast: !cur.isActive ? tr('toast_enabled') : tr('toast_paused'),
        };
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
        const target = receipt.planId
          ? tr('bil_target_plan', { id: receipt.planId })
          : tr('bil_target_topup');
        return { view: renderAdminReceiptDetail(receipt, target, tr) };
      }
      case 'rcimg': {
        const id = parsePosInt(parts[2], 0);
        const receipt = await this.deps.billing.getReceiptForAdmin(admin.id, id);
        const target = receipt.planId
          ? tr('bil_target_plan', { id: receipt.planId })
          : tr('bil_target_topup');
        if (receipt.fileId) {
          try {
            await this.deps.api.call('sendPhoto', {
              chat_id: admin.id,
              photo: receipt.fileId,
              caption: `#${receipt.id} · ${receipt.referenceText}`,
            });
          } catch {
            await this.deps.api
              .call('sendDocument', {
                chat_id: admin.id,
                document: receipt.fileId,
                caption: `#${receipt.id} · ${receipt.referenceText}`,
              })
              .catch(() => undefined);
          }
        }
        return {
          view: renderAdminReceiptDetail(receipt, target, tr),
          toast: receipt.fileId ? tr('toast_receipt_media_sent') : tr('toast_no_media'),
        };
      }
      case 'rca': {
        const id = parsePosInt(parts[2], 0);
        const out = await this.deps.billing.approveReceipt(admin.id, id);
        await this.notifyReceiptUser(out.receipt.userId, id, 'approved', out.receipt.amount, null);
        if (out.referralReward) {
          await this.notifyReferrer(out.referralReward.referrerId, out.referralReward.rewardAmount);
        }
        const target = out.receipt.planId
          ? tr('bil_target_plan', { id: out.receipt.planId })
          : tr('bil_target_topup');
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

  private async advancePlanWizard(
    admin: User,
    dialog: PlanWizardState,
    fieldCode: string,
    rawVal: string,
    locale: Locale,
    tr: Translator,
  ): Promise<{ view: ScreenView; toast?: string; alert?: boolean }> {
    const draft = { ...dialog.draft };
    switch (fieldCode) {
      case 'prc': {
        draft.priceStars = parseNonNegInt(rawVal, 'priceStars');
        const next: PlanWizardState = { kind: 'admin_plan_wizard', step: 'durationDays', draft };
        await this.deps.dialogs.set(admin.id, next);
        return { view: renderPlanWizardStep(next, tr), toast: tr('toast_saved') };
      }
      case 'dur': {
        draft.durationDays = parseNonNegInt(rawVal, 'durationDays');
        const next: PlanWizardState = { kind: 'admin_plan_wizard', step: 'maxChannels', draft };
        await this.deps.dialogs.set(admin.id, next);
        return { view: renderPlanWizardStep(next, tr), toast: tr('toast_saved') };
      }
      case 'ch': {
        draft.maxChannels = parseNonNegInt(rawVal, 'maxChannels');
        const next: PlanWizardState = {
          kind: 'admin_plan_wizard',
          step: 'maxSourcesPerChannel',
          draft,
        };
        await this.deps.dialogs.set(admin.id, next);
        return { view: renderPlanWizardStep(next, tr), toast: tr('toast_saved') };
      }
      case 'src': {
        draft.maxSourcesPerChannel = parseNonNegInt(rawVal, 'maxSourcesPerChannel');
        const next: PlanWizardState = { kind: 'admin_plan_wizard', step: 'dailyPosts', draft };
        await this.deps.dialogs.set(admin.id, next);
        return { view: renderPlanWizardStep(next, tr), toast: tr('toast_saved') };
      }
      case 'pub': {
        draft.dailyPosts = parseNonNegInt(rawVal, 'dailyPosts');
        const next: PlanWizardState = { kind: 'admin_plan_wizard', step: 'dailyAiRequests', draft };
        await this.deps.dialogs.set(admin.id, next);
        return { view: renderPlanWizardStep(next, tr), toast: tr('toast_saved') };
      }
      case 'ai': {
        draft.dailyAiRequests = parseNonNegInt(rawVal, 'dailyAiRequests');
        const next: PlanWizardState = {
          kind: 'admin_plan_wizard',
          step: 'allowDiscussionQa',
          draft,
        };
        await this.deps.dialogs.set(admin.id, next);
        return { view: renderPlanWizardStep(next, tr), toast: tr('toast_saved') };
      }
      case 'qa': {
        const allowDiscussionQa = rawVal === '1';
        const created = await this.finalizePlanWizard(admin.id, draft, allowDiscussionQa);
        await this.deps.dialogs.clear(admin.id);
        return {
          view: renderAdminPlanDetail(created, locale, tr),
          toast: tr('admin_plan_created_toast'),
        };
      }
      default:
        return { view: renderPlanWizardStep(dialog, tr) };
    }
  }

  private async finalizePlanWizard(
    adminId: number,
    draft: PlanWizardState['draft'],
    allowDiscussionQa: boolean,
  ): Promise<Plan> {
    const nameEn = (draft.nameEn ?? 'Custom Plan').trim();
    const nameFa = (draft.nameFa ?? nameEn).trim();
    const baseSlug =
      nameEn
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 22) || 'plan';
    const existingAll = await this.deps.plans.listAllPlans(adminId);
    const taken = new Set(existingAll.map((p) => p.slug));
    let slug = baseSlug.length >= 2 ? baseSlug : `plan_${this.deps.clock.now() % 10000}`;
    if (taken.has(slug)) {
      slug = `${slug.slice(0, 24)}_${this.deps.clock.now() % 100000}`;
    }
    return this.deps.plans.createPlan(adminId, {
      slug,
      nameEn,
      nameFa,
      priceStars: draft.priceStars ?? 0,
      durationDays: draft.durationDays ?? 30,
      maxChannels: draft.maxChannels ?? 1,
      maxSourcesPerChannel: draft.maxSourcesPerChannel ?? 5,
      dailyPosts: draft.dailyPosts ?? 20,
      dailyAiRequests: draft.dailyAiRequests ?? 50,
      allowPrivateAi: true,
      allowDiscussionQa,
    });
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
          if (!amtStr || !/^\d+$/.test(amtStr) || (!photoFileId && rest.join('|').length < 2)) {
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

      case 'admin_manual_pay_text': {
        const nextText = text.toLowerCase() === 'clear' ? '' : text;
        await this.deps.billing.updateManualPaymentInstructions(
          user.id,
          dialog.locale === 'fa' ? { instructionsFa: nextText } : { instructionsEn: nextText },
        );
        await this.deps.dialogs.clear(user.id);
        return this.buildAdminBillingHome(tr);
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

      case 'admin_plan_wizard': {
        // Backwards-compatible power-user single-line shortcut on step 1 if 11 |-separated fields are sent
        if (dialog.step === 'nameFa' && text.includes('|')) {
          const segs = text.split('|').map((s) => s.trim());
          if (segs.length >= 11) {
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
              allowPrivateAi: true,
              allowDiscussionQa: segs[10] === '1',
            });
            await this.deps.dialogs.clear(user.id);
            return renderAdminPlanDetail(created, locale, tr);
          }
        }

        const draft = { ...dialog.draft };
        switch (dialog.step) {
          case 'nameFa': {
            if (text.length < 2 || text.length > 60) {
              throw new DomainError('VALIDATION', 'Plan name must be 2–60 characters.');
            }
            draft.nameFa = text;
            const next: PlanWizardState = { kind: 'admin_plan_wizard', step: 'nameEn', draft };
            await this.deps.dialogs.set(user.id, next);
            return renderPlanWizardStep(next, tr);
          }
          case 'nameEn': {
            if (text.length < 2 || text.length > 60) {
              throw new DomainError('VALIDATION', 'English plan name must be 2–60 characters.');
            }
            draft.nameEn = text;
            const next: PlanWizardState = { kind: 'admin_plan_wizard', step: 'priceStars', draft };
            await this.deps.dialogs.set(user.id, next);
            return renderPlanWizardStep(next, tr);
          }
          case 'priceStars': {
            draft.priceStars = parseNonNegInt(text, 'priceStars');
            const next: PlanWizardState = {
              kind: 'admin_plan_wizard',
              step: 'durationDays',
              draft,
            };
            await this.deps.dialogs.set(user.id, next);
            return renderPlanWizardStep(next, tr);
          }
          case 'durationDays': {
            draft.durationDays = parseNonNegInt(text, 'durationDays');
            const next: PlanWizardState = { kind: 'admin_plan_wizard', step: 'maxChannels', draft };
            await this.deps.dialogs.set(user.id, next);
            return renderPlanWizardStep(next, tr);
          }
          case 'maxChannels': {
            draft.maxChannels = parseNonNegInt(text, 'maxChannels');
            const next: PlanWizardState = {
              kind: 'admin_plan_wizard',
              step: 'maxSourcesPerChannel',
              draft,
            };
            await this.deps.dialogs.set(user.id, next);
            return renderPlanWizardStep(next, tr);
          }
          case 'maxSourcesPerChannel': {
            draft.maxSourcesPerChannel = parseNonNegInt(text, 'maxSourcesPerChannel');
            const next: PlanWizardState = { kind: 'admin_plan_wizard', step: 'dailyPosts', draft };
            await this.deps.dialogs.set(user.id, next);
            return renderPlanWizardStep(next, tr);
          }
          case 'dailyPosts': {
            draft.dailyPosts = parseNonNegInt(text, 'dailyPosts');
            const next: PlanWizardState = {
              kind: 'admin_plan_wizard',
              step: 'dailyAiRequests',
              draft,
            };
            await this.deps.dialogs.set(user.id, next);
            return renderPlanWizardStep(next, tr);
          }
          case 'dailyAiRequests': {
            draft.dailyAiRequests = parseNonNegInt(text, 'dailyAiRequests');
            const next: PlanWizardState = {
              kind: 'admin_plan_wizard',
              step: 'allowDiscussionQa',
              draft,
            };
            await this.deps.dialogs.set(user.id, next);
            return renderPlanWizardStep(next, tr);
          }
          case 'allowDiscussionQa': {
            const lower = text.toLowerCase();
            const qaOn =
              lower === '1' ||
              lower === 'yes' ||
              lower === 'true' ||
              lower === 'بله' ||
              lower === 'فعال';
            const created = await this.finalizePlanWizard(user.id, draft, qaOn);
            await this.deps.dialogs.clear(user.id);
            return renderAdminPlanDetail(created, locale, tr);
          }
        }
        return null;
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
          allowPrivateAi: true,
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
        const target = rejected.planId
          ? tr('bil_target_plan', { id: rejected.planId })
          : tr('bil_target_topup');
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

function renderPlanWizardStep(state: PlanWizardState, tr: Translator): ScreenView {
  const cancelRow = [inlineButton(tr('btn_cancel'), 'adm:pl')];
  switch (state.step) {
    case 'nameFa':
      return { text: tr('plan_wiz_step_name_fa'), keyboard: [cancelRow] };
    case 'nameEn':
      return {
        text: tr('plan_wiz_step_name_en', { nameFa: state.draft.nameFa ?? '' }),
        keyboard: [cancelRow],
      };
    case 'priceStars':
      return {
        text: tr('plan_wiz_step_price'),
        keyboard: [
          [
            inlineButton(tr('plan_price_free'), 'adm:paw:prc:0'),
            inlineButton('100 ⭐', 'adm:paw:prc:100'),
          ],
          [inlineButton('250 ⭐', 'adm:paw:prc:250'), inlineButton('500 ⭐', 'adm:paw:prc:500')],
          cancelRow,
        ],
      };
    case 'durationDays':
      return {
        text: tr('plan_wiz_step_duration'),
        keyboard: [
          [
            inlineButton(tr('admin_plan_unlimited_days'), 'adm:paw:dur:0'),
            inlineButton(tr('admin_plan_days_val', { days: 7 }), 'adm:paw:dur:7'),
          ],
          [
            inlineButton(tr('admin_plan_days_val', { days: 30 }), 'adm:paw:dur:30'),
            inlineButton(tr('admin_plan_days_val', { days: 90 }), 'adm:paw:dur:90'),
          ],
          cancelRow,
        ],
      };
    case 'maxChannels':
      return {
        text: tr('plan_wiz_step_channels'),
        keyboard: [
          [inlineButton('1', 'adm:paw:ch:1'), inlineButton('3', 'adm:paw:ch:3')],
          [inlineButton('5', 'adm:paw:ch:5'), inlineButton('20', 'adm:paw:ch:20')],
          cancelRow,
        ],
      };
    case 'maxSourcesPerChannel':
      return {
        text: tr('plan_wiz_step_sources'),
        keyboard: [
          [inlineButton('3', 'adm:paw:src:3'), inlineButton('10', 'adm:paw:src:10')],
          [inlineButton('20', 'adm:paw:src:20'), inlineButton('50', 'adm:paw:src:50')],
          cancelRow,
        ],
      };
    case 'dailyPosts':
      return {
        text: tr('plan_wiz_step_posts'),
        keyboard: [
          [inlineButton('10', 'adm:paw:pub:10'), inlineButton('50', 'adm:paw:pub:50')],
          [inlineButton('100', 'adm:paw:pub:100'), inlineButton('500', 'adm:paw:pub:500')],
          cancelRow,
        ],
      };
    case 'dailyAiRequests':
      return {
        text: tr('plan_wiz_step_ai'),
        keyboard: [
          [inlineButton('20', 'adm:paw:ai:20'), inlineButton('100', 'adm:paw:ai:100')],
          [inlineButton('300', 'adm:paw:ai:300'), inlineButton('1000', 'adm:paw:ai:1000')],
          cancelRow,
        ],
      };
    case 'allowDiscussionQa':
      return {
        text: tr('plan_wiz_step_qa'),
        keyboard: [
          [
            inlineButton(tr('yes_badge'), 'adm:paw:qa:1'),
            inlineButton(tr('no_badge'), 'adm:paw:qa:0'),
          ],
          cancelRow,
        ],
      };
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
