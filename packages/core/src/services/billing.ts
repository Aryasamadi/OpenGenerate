import type { PreCheckoutQuery, SuccessfulPayment } from '@grammyjs/types';
import type { Logger } from '../ports.js';
import type {
  OrderStatus,
  PaymentOrder,
  PaymentOrderRepository,
  PaymentReceipt,
  PaymentReceiptRepository,
  Plan,
  ReceiptStatus,
  RefundDestination,
  SubscriptionRepository,
} from '../storage/phase2-repositories.js';
import type {
  AuditRepository,
  PageResult,
  SettingsRepository,
  UserRepository,
} from '../storage/repositories.js';
import { type BotApi, TelegramApiError } from '../telegram/api.js';
import { DomainError } from './errors.js';
import type { PlanService } from './plans.js';
import type { PromoService } from './promos.js';
import type { ReferralService } from './referrals.js';
import type { UserManagementService } from './user-management.js';
import type { WalletService } from './wallet.js';

const MANUAL_RECEIPTS_KEY = 'manual_receipts_config';
const MAX_PENDING_RECEIPTS_PER_USER = 3;
const MAX_TOPUP_STARS = 100_000;

export interface ManualReceiptsConfig {
  /** Off by default. Telegram policy requires Telegram Stars (XTR) for digital goods & services. */
  enabled: boolean;
  instructionsEn: string;
  instructionsFa: string;
}

const DEFAULT_MANUAL_RECEIPTS_CONFIG: ManualReceiptsConfig = {
  enabled: false,
  instructionsEn:
    'Send your payment receipt photo or transaction reference number below. An administrator will verify and credit your account.',
  instructionsFa:
    'تصویر رسید پرداخت یا کد پیگیری تراکنش را در ادامه ارسال کنید. پس از بررسی مدیر، اشتراک یا موجودی شما فعال می‌شود.',
};

export interface PaidOrderOutcome {
  order: PaymentOrder;
  duplicate: boolean;
  referralReward: { referrerId: number; rewardAmount: number } | null;
}

export class BillingService {
  constructor(
    private readonly orders: PaymentOrderRepository,
    private readonly receipts: PaymentReceiptRepository,
    private readonly subs: SubscriptionRepository,
    private readonly users: UserRepository,
    private readonly settings: SettingsRepository,
    private readonly audit: AuditRepository,
    private readonly api: BotApi,
    private readonly logger: Logger,
    private readonly plans: PlanService,
    private readonly promos: PromoService,
    private readonly wallet: WalletService,
    private readonly referrals: ReferralService,
    private readonly userMgmt: UserManagementService,
  ) {}

  // ---------------------------------------------------------------------------
  // Optional Manual Receipts Config (OFF by default)
  // ---------------------------------------------------------------------------

  async getManualReceiptsConfig(): Promise<ManualReceiptsConfig> {
    const saved = await this.settings.get<Partial<ManualReceiptsConfig>>(MANUAL_RECEIPTS_KEY);
    return {
      enabled: saved?.enabled ?? DEFAULT_MANUAL_RECEIPTS_CONFIG.enabled,
      instructionsEn: saved?.instructionsEn ?? DEFAULT_MANUAL_RECEIPTS_CONFIG.instructionsEn,
      instructionsFa: saved?.instructionsFa ?? DEFAULT_MANUAL_RECEIPTS_CONFIG.instructionsFa,
    };
  }

  async setManualReceiptsEnabled(actorId: number, enabled: boolean): Promise<ManualReceiptsConfig> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const cur = await this.getManualReceiptsConfig();
    const next: ManualReceiptsConfig = { ...cur, enabled };
    await this.settings.set(MANUAL_RECEIPTS_KEY, next, actorId);
    await this.audit.record({
      actorId,
      action: 'billing.manual_receipts_toggled',
      targetType: 'setting',
      targetId: MANUAL_RECEIPTS_KEY,
      details: { enabled },
    });
    return next;
  }

  /** Update admin-configured manual payment instructions (card/wallet/account details, or empty string). */
  async updateManualPaymentInstructions(
    actorId: number,
    patch: { instructionsFa?: string; instructionsEn?: string },
  ): Promise<ManualReceiptsConfig> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const cur = await this.getManualReceiptsConfig();
    const sanitize = (raw: string): string => {
      const trimmed = raw.trim();
      if (trimmed.length > 2000) {
        throw new DomainError(
          'VALIDATION',
          'Manual payment instructions cannot exceed 2000 characters.',
        );
      }
      return trimmed;
    };
    const next: ManualReceiptsConfig = {
      ...cur,
      instructionsFa:
        patch.instructionsFa !== undefined ? sanitize(patch.instructionsFa) : cur.instructionsFa,
      instructionsEn:
        patch.instructionsEn !== undefined ? sanitize(patch.instructionsEn) : cur.instructionsEn,
    };
    await this.settings.set(MANUAL_RECEIPTS_KEY, next, actorId);
    await this.audit.record({
      actorId,
      action: 'billing.manual_instructions_updated',
      targetType: 'setting',
      targetId: MANUAL_RECEIPTS_KEY,
      details: {
        updatedFa: patch.instructionsFa !== undefined,
        updatedEn: patch.instructionsEn !== undefined,
      },
    });
    return next;
  }

  // ---------------------------------------------------------------------------
  // Telegram Stars Checkout (XTR — First-Class Payment Rail)
  // ---------------------------------------------------------------------------

  async createStarsPlanCheckout(
    userId: number,
    chatId: number,
    planId: number,
    promoCode?: string | null,
    locale: 'en' | 'fa' = 'en',
  ): Promise<{ order: PaymentOrder; activatedImmediately: boolean; plan: Plan }> {
    const user = await this.users.getById(userId);
    if (!user || user.isBanned) {
      throw new DomainError('FORBIDDEN', 'Account cannot make purchases.');
    }
    const plan = await this.plans.getPlan(planId);
    if (!plan.isActive) throw new DomainError('CONFLICT', 'This plan is currently unavailable.');
    if (plan.priceStars <= 0) {
      throw new DomainError('VALIDATION', 'Free plans do not require payment.');
    }

    let promoId: number | null = null;
    let discountAmount = 0;
    let finalAmount = plan.priceStars;

    if (promoCode?.trim()) {
      const evaluated = await this.promos.evaluateForUser(
        promoCode,
        userId,
        plan.id,
        plan.priceStars,
      );
      promoId = evaluated.promo.id;
      discountAmount = evaluated.discountAmount;
      finalAmount = evaluated.finalAmount;
    }

    const payload = `og_plan_${userId}_${crypto.randomUUID().slice(0, 16)}`;

    // 100% promo discount: activate immediately without sending a 0-Star invoice (Telegram forbids 0 XTR).
    if (finalAmount === 0 && promoId !== null) {
      const reserved = await this.promos.reserveGlobalSlot(promoId);
      if (!reserved) {
        throw new DomainError('CONFLICT', 'This promo code has reached its redemption limit.');
      }
      const order = await this.orders.create({
        userId,
        kind: 'plan_purchase',
        method: 'stars',
        planId: plan.id,
        promoCodeId: promoId,
        originalAmount: plan.priceStars,
        discountAmount,
        finalAmount: 0,
        currency: 'XTR',
        invoicePayload: payload,
        status: 'paid',
      });
      await this.promos.recordOrderRedemption(promoId, userId, order.id, discountAmount);
      await this.plans.activatePlanForUser(userId, plan.id, order.id);
      await this.audit.record({
        actorId: userId,
        action: 'billing.plan_activated_free_promo',
        targetType: 'order',
        targetId: String(order.id),
        details: { planId: plan.id, promoId },
      });
      return { order, activatedImmediately: true, plan };
    }

    const order = await this.orders.create({
      userId,
      kind: 'plan_purchase',
      method: 'stars',
      planId: plan.id,
      promoCodeId: promoId,
      originalAmount: plan.priceStars,
      discountAmount,
      finalAmount,
      currency: 'XTR',
      invoicePayload: payload,
      status: 'pending',
    });

    const title = locale === 'fa' ? `اشتراک ${plan.nameFa}` : `${plan.nameEn} Plan`;
    const description =
      locale === 'fa'
        ? plan.descriptionFa || `فعال‌سازی پلن ${plan.nameFa} به مدت ${plan.durationDays} روز`
        : plan.descriptionEn || `Activate ${plan.nameEn} for ${plan.durationDays} days`;

    await this.api.call('sendInvoice', {
      chat_id: chatId,
      title,
      description,
      payload: order.invoicePayload,
      currency: 'XTR',
      prices: [{ label: title, amount: finalAmount }],
    });

    return { order, activatedImmediately: false, plan };
  }

  async createStarsWalletTopup(
    userId: number,
    chatId: number,
    amountStars: number,
    locale: 'en' | 'fa' = 'en',
  ): Promise<PaymentOrder> {
    const user = await this.users.getById(userId);
    if (!user || user.isBanned) {
      throw new DomainError('FORBIDDEN', 'Account cannot top up wallet.');
    }
    if (!Number.isSafeInteger(amountStars) || amountStars < 1 || amountStars > MAX_TOPUP_STARS) {
      throw new DomainError(
        'VALIDATION',
        `Top-up amount must be between 1 and ${MAX_TOPUP_STARS} Stars.`,
      );
    }

    const payload = `og_topup_${userId}_${crypto.randomUUID().slice(0, 16)}`;
    const order = await this.orders.create({
      userId,
      kind: 'wallet_topup',
      method: 'stars',
      planId: null,
      promoCodeId: null,
      originalAmount: amountStars,
      discountAmount: 0,
      finalAmount: amountStars,
      currency: 'XTR',
      invoicePayload: payload,
      status: 'pending',
    });

    const title =
      locale === 'fa' ? `شارژ کیف پول (${amountStars} ⭐)` : `Wallet Top-Up (${amountStars} ⭐)`;
    const description =
      locale === 'fa'
        ? `افزایش اعتبار کیف پول داخلی به میزان ${amountStars} استارز`
        : `Add ${amountStars} Stars credit to your internal OpenGenerate wallet.`;

    await this.api.call('sendInvoice', {
      chat_id: chatId,
      title,
      description,
      payload: order.invoicePayload,
      currency: 'XTR',
      prices: [{ label: title, amount: amountStars }],
    });

    return order;
  }

  /** Validate Telegram Stars pre_checkout_query within the 10-second Telegram SLA. */
  async handlePreCheckoutQuery(query: PreCheckoutQuery): Promise<{ ok: boolean; reason?: string }> {
    const reject = async (reason: string) => {
      await this.api.call('answerPreCheckoutQuery', {
        pre_checkout_query_id: query.id,
        ok: false,
        error_message: reason,
      });
      return { ok: false, reason };
    };

    const user = await this.users.getById(query.from.id);
    if (user?.isBanned) return reject('Your account has been suspended.');

    const order = await this.orders.getByPayload(query.invoice_payload);
    if (order?.status !== 'pending') {
      return reject('This invoice is no longer valid or has already been paid.');
    }
    if (order.userId !== query.from.id) {
      return reject('This invoice belongs to another user.');
    }
    if (order.currency !== query.currency || order.finalAmount !== query.total_amount) {
      return reject('Payment amount mismatch.');
    }
    if (order.promoCodeId !== null) {
      const stillValid = await this.promos.isPromoStillAvailable(order.promoCodeId);
      if (!stillValid) {
        return reject('The applied promo code is no longer available.');
      }
    }

    await this.api.call('answerPreCheckoutQuery', {
      pre_checkout_query_id: query.id,
      ok: true,
    });
    return { ok: true };
  }

  /** Idempotently finalize a Telegram Stars successful_payment message. */
  async handleSuccessfulPayment(
    userId: number,
    payment: SuccessfulPayment,
  ): Promise<PaidOrderOutcome> {
    const order = await this.orders.getByPayload(payment.invoice_payload);
    if (!order) {
      throw new DomainError('NOT_FOUND', `Order not found for payload ${payment.invoice_payload}`);
    }
    if (order.userId !== userId) {
      throw new DomainError('FORBIDDEN', 'Payment user mismatch.');
    }

    const paid = await this.orders.markPaidAtomic(
      order.id,
      payment.telegram_payment_charge_id,
      payment.provider_payment_charge_id,
    );
    if (!paid) {
      return { order, duplicate: true, referralReward: null };
    }

    if (paid.promoCodeId !== null) {
      await this.promos.claimRedemption(paid.promoCodeId, userId, paid.id, paid.discountAmount);
    }

    if (paid.kind === 'plan_purchase' && paid.planId !== null) {
      await this.plans.activatePlanForUser(userId, paid.planId, paid.id);
    } else if (paid.kind === 'wallet_topup') {
      await this.wallet.credit(userId, paid.finalAmount, 'topup', `stars_topup:${paid.id}`, {
        refType: 'order',
        refId: String(paid.id),
        note: 'Telegram Stars wallet top-up',
      });
    }

    const referralReward = await this.referrals.grantFirstPurchaseReward(
      userId,
      paid.id,
      paid.finalAmount,
    );

    await this.audit.record({
      actorId: userId,
      action: 'billing.stars_order_paid',
      targetType: 'order',
      targetId: String(paid.id),
      details: {
        kind: paid.kind,
        planId: paid.planId,
        finalAmount: paid.finalAmount,
        currency: paid.currency,
      },
    });

    return { order: paid, duplicate: false, referralReward };
  }

  // ---------------------------------------------------------------------------
  // Internal Wallet Purchase (Instant, Atomic Single-Statement Debit)
  // ---------------------------------------------------------------------------

  async purchasePlanWithWallet(
    userId: number,
    planId: number,
    promoCode?: string | null,
  ): Promise<PaidOrderOutcome> {
    const user = await this.users.getById(userId);
    if (!user || user.isBanned) {
      throw new DomainError('FORBIDDEN', 'Account cannot make purchases.');
    }
    const plan = await this.plans.getPlan(planId);
    if (!plan.isActive) throw new DomainError('CONFLICT', 'This plan is currently unavailable.');
    if (plan.priceStars <= 0) {
      throw new DomainError('VALIDATION', 'Free plans do not require payment.');
    }

    let promoId: number | null = null;
    let discountAmount = 0;
    let finalAmount = plan.priceStars;

    if (promoCode?.trim()) {
      const evaluated = await this.promos.evaluateForUser(
        promoCode,
        userId,
        plan.id,
        plan.priceStars,
      );
      promoId = evaluated.promo.id;
      discountAmount = evaluated.discountAmount;
      finalAmount = evaluated.finalAmount;
      const reserved = await this.promos.reserveGlobalSlot(promoId);
      if (!reserved) {
        throw new DomainError('CONFLICT', 'This promo code has reached its redemption limit.');
      }
    }

    const payload = `og_wal_${userId}_${crypto.randomUUID().slice(0, 16)}`;

    if (finalAmount > 0) {
      try {
        await this.wallet.debit(userId, finalAmount, 'purchase', `wallet_purchase:${payload}`, {
          refType: 'plan',
          refId: String(plan.id),
          note: `Purchase plan ${plan.slug}`,
        });
      } catch (err) {
        if (promoId !== null) await this.promos.releaseGlobalSlot(promoId);
        throw err;
      }
    }

    const order = await this.orders.create({
      userId,
      kind: 'plan_purchase',
      method: 'wallet',
      planId: plan.id,
      promoCodeId: promoId,
      originalAmount: plan.priceStars,
      discountAmount,
      finalAmount,
      currency: 'XTR',
      invoicePayload: payload,
      status: 'paid',
    });

    if (promoId !== null) {
      await this.promos.recordOrderRedemption(promoId, userId, order.id, discountAmount);
    }

    await this.plans.activatePlanForUser(userId, plan.id, order.id);

    const referralReward = await this.referrals.grantFirstPurchaseReward(
      userId,
      order.id,
      order.finalAmount,
    );

    await this.audit.record({
      actorId: userId,
      action: 'billing.wallet_order_paid',
      targetType: 'order',
      targetId: String(order.id),
      details: { planId: plan.id, finalAmount },
    });

    return { order, duplicate: false, referralReward };
  }

  // ---------------------------------------------------------------------------
  // Refunds (Super Admin — Internal Wallet OR Telegram Stars)
  // ---------------------------------------------------------------------------

  async listOrders(
    actorId: number,
    status: 'all' | OrderStatus = 'paid',
    page = 1,
    pageSize = 6,
  ): Promise<PageResult<PaymentOrder>> {
    await this.userMgmt.assertSuperAdmin(actorId);
    return this.orders.listAll(status, page, pageSize);
  }

  async getOrderForAdmin(actorId: number, orderId: number): Promise<PaymentOrder> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const o = await this.orders.getById(orderId);
    if (!o) throw new DomainError('NOT_FOUND', `Order #${orderId} not found.`);
    return o;
  }

  async refundOrder(
    actorId: number,
    orderId: number,
    destination: RefundDestination,
    note?: string | null,
  ): Promise<PaymentOrder> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const order = await this.orders.getById(orderId);
    if (!order) throw new DomainError('NOT_FOUND', `Order #${orderId} not found.`);
    if (order.status !== 'paid') {
      throw new DomainError(
        'CONFLICT',
        `Order #${orderId} is not in paid state (${order.status}).`,
      );
    }
    if (order.finalAmount <= 0) {
      throw new DomainError('CONFLICT', 'Zero-amount orders cannot be refunded.');
    }

    if (destination === 'stars') {
      if (order.method !== 'stars' || !order.telegramPaymentChargeId) {
        throw new DomainError(
          'VALIDATION',
          'Stars refund is only available for orders paid via Telegram Stars.',
        );
      }
      try {
        await this.api.call('refundStarPayment', {
          user_id: order.userId,
          telegram_payment_charge_id: order.telegramPaymentChargeId,
        });
      } catch (err) {
        const msg = err instanceof TelegramApiError ? err.description : String(err);
        this.logger.error('billing.stars_refund_failed', { orderId, error: msg });
        throw new DomainError('CONFLICT', `Telegram rejected Stars refund: ${msg}`);
      }
    }

    const refunded = await this.orders.markRefundedAtomic(order.id, actorId, destination);
    if (!refunded) {
      throw new DomainError('CONFLICT', `Order #${orderId} was already refunded.`);
    }

    if (destination === 'wallet') {
      await this.wallet.credit(
        order.userId,
        order.finalAmount,
        'refund',
        `refund_order:${order.id}`,
        {
          refType: 'order',
          refId: String(order.id),
          note: note?.trim() || `Refund for order #${order.id}`,
        },
      );
    }

    if (order.kind === 'plan_purchase') {
      await this.subs.markRefundedByOrder(order.id);
    }

    await this.audit.record({
      actorId,
      action: 'billing.order_refunded',
      targetType: 'order',
      targetId: String(order.id),
      details: {
        userId: order.userId,
        amount: order.finalAmount,
        destination,
        note: note?.trim() || null,
      },
    });

    return refunded;
  }

  // ---------------------------------------------------------------------------
  // Optional Manual Payment Receipts (Off by Default)
  // ---------------------------------------------------------------------------

  async submitReceipt(
    userId: number,
    input: {
      planId?: number | null;
      promoCode?: string | null;
      amount?: number;
      fileId?: string | null;
      referenceText: string;
    },
  ): Promise<PaymentReceipt> {
    const cfg = await this.getManualReceiptsConfig();
    if (!cfg.enabled) {
      throw new DomainError('FORBIDDEN', 'Manual payment receipts are disabled on this platform.');
    }
    const user = await this.users.getById(userId);
    if (!user || user.isBanned) {
      throw new DomainError('FORBIDDEN', 'Account cannot submit payment receipts.');
    }
    const pendingCount = await this.receipts.countPendingByUser(userId);
    if (pendingCount >= MAX_PENDING_RECEIPTS_PER_USER) {
      throw new DomainError(
        'LIMIT_EXCEEDED',
        `You already have ${MAX_PENDING_RECEIPTS_PER_USER} pending receipts awaiting review.`,
      );
    }

    const rawRef = (input.referenceText ?? '').trim();
    const hasFile = Boolean(input.fileId && input.fileId.trim().length > 0);
    const referenceText = rawRef || (hasFile ? 'Receipt media attached' : '');
    if (referenceText.length < 2 || referenceText.length > 500) {
      throw new DomainError(
        'VALIDATION',
        'Send a receipt photo/file or a payment reference text (2–500 characters).',
      );
    }

    let planId: number | null = null;
    let promoCodeId: number | null = null;
    let amount = input.amount ?? 0;

    if (input.planId !== undefined && input.planId !== null) {
      const plan = await this.plans.getPlan(input.planId);
      if (!plan.isActive || plan.priceStars <= 0) {
        throw new DomainError('VALIDATION', 'Invalid paid plan selected.');
      }
      planId = plan.id;
      amount = plan.priceStars;
      if (input.promoCode?.trim()) {
        const evaluated = await this.promos.evaluateForUser(
          input.promoCode,
          userId,
          plan.id,
          plan.priceStars,
        );
        promoCodeId = evaluated.promo.id;
        amount = evaluated.finalAmount;
      }
    }

    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new DomainError('VALIDATION', 'Receipt amount must be a positive integer.');
    }

    const receipt = await this.receipts.create({
      userId,
      planId,
      promoCodeId,
      amount,
      fileId: input.fileId ?? null,
      referenceText,
    });

    await this.audit.record({
      actorId: userId,
      action: 'receipt.submitted',
      targetType: 'payment_receipt',
      targetId: String(receipt.id),
      details: { planId, amount },
    });
    return receipt;
  }

  async listUserReceipts(
    userId: number,
    page = 1,
    pageSize = 6,
  ): Promise<PageResult<PaymentReceipt>> {
    return this.receipts.listByUser(userId, page, pageSize);
  }

  async listAdminReceipts(
    actorId: number,
    filter: 'all' | ReceiptStatus = 'pending',
    page = 1,
    pageSize = 6,
  ): Promise<PageResult<PaymentReceipt>> {
    await this.userMgmt.assertSuperAdmin(actorId);
    return this.receipts.listAll(filter, page, pageSize);
  }

  async getReceiptForAdmin(actorId: number, receiptId: number): Promise<PaymentReceipt> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const r = await this.receipts.getById(receiptId);
    if (!r) throw new DomainError('NOT_FOUND', `Receipt #${receiptId} not found.`);
    return r;
  }

  async approveReceipt(
    actorId: number,
    receiptId: number,
    reviewNote?: string | null,
  ): Promise<{
    receipt: PaymentReceipt;
    order: PaymentOrder;
    referralReward: { referrerId: number; rewardAmount: number } | null;
  }> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const note = reviewNote?.trim().slice(0, 300) || null;
    const approved = await this.receipts.reviewAtomic(receiptId, 'approved', actorId, note);
    if (!approved) {
      throw new DomainError('CONFLICT', `Receipt #${receiptId} is not pending or does not exist.`);
    }

    const order = await this.orders.create({
      userId: approved.userId,
      kind: approved.planId !== null ? 'plan_purchase' : 'wallet_topup',
      method: 'manual_receipt',
      planId: approved.planId,
      promoCodeId: approved.promoCodeId,
      originalAmount: approved.amount,
      discountAmount: 0,
      finalAmount: approved.amount,
      currency: 'XTR',
      invoicePayload: `og_rcpt_${approved.id}`,
      status: 'paid',
    });

    if (approved.promoCodeId !== null) {
      await this.promos.claimRedemption(approved.promoCodeId, approved.userId, order.id, 0);
    }

    if (approved.planId !== null) {
      await this.plans.activatePlanForUser(approved.userId, approved.planId, order.id);
    } else {
      await this.wallet.credit(
        approved.userId,
        approved.amount,
        'receipt_credit',
        `receipt_credit:${approved.id}`,
        {
          refType: 'receipt',
          refId: String(approved.id),
          note: note || `Approved receipt #${approved.id}`,
        },
      );
    }

    const referralReward = await this.referrals.grantFirstPurchaseReward(
      approved.userId,
      order.id,
      order.finalAmount,
    );

    await this.audit.record({
      actorId,
      action: 'receipt.approved',
      targetType: 'payment_receipt',
      targetId: String(approved.id),
      details: {
        userId: approved.userId,
        planId: approved.planId,
        amount: approved.amount,
        orderId: order.id,
      },
    });

    return { receipt: approved, order, referralReward };
  }

  async rejectReceipt(
    actorId: number,
    receiptId: number,
    reviewNote?: string | null,
  ): Promise<PaymentReceipt> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const note = reviewNote?.trim().slice(0, 300) || null;
    const rejected = await this.receipts.reviewAtomic(receiptId, 'rejected', actorId, note);
    if (!rejected) {
      throw new DomainError('CONFLICT', `Receipt #${receiptId} is not pending or does not exist.`);
    }
    await this.audit.record({
      actorId,
      action: 'receipt.rejected',
      targetType: 'payment_receipt',
      targetId: String(rejected.id),
      details: { userId: rejected.userId, note },
    });
    return rejected;
  }

  async summary(): Promise<{
    paidCount: number;
    paidTotal: number;
    refundedCount: number;
    pendingReceipts: number;
  }> {
    const [rev, pendingReceipts] = await Promise.all([
      this.orders.revenueSummary(),
      this.receipts.countPending(),
    ]);
    return { ...rev, pendingReceipts };
  }
}
