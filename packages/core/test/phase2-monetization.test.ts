import {
  type BotApi,
  type BotMethod,
  type BotParams,
  type BotResult,
  createApp,
  createConsoleLogger,
  migrate,
} from '@opengenerate/core';
import { describe, expect, it } from 'vitest';
import { SqliteDriver } from '../../node/src/drivers/sqlite.js';

function fakeClock(start = 1_700_000_000) {
  let now = start;
  return {
    now: () => now,
    advance: (sec: number) => {
      now += sec;
    },
  };
}

const noopFetch = async () => {
  throw new Error('fetch not expected');
};

function makeBotApi() {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
  const api: BotApi = {
    async call<M extends BotMethod>(method: M, params?: BotParams<M>): Promise<BotResult<M>> {
      calls.push({ method: String(method), params: params as Record<string, unknown> | undefined });
      if (method === 'sendMessage') return { message_id: 100 } as unknown as BotResult<M>;
      if (method === 'getMe')
        return {
          id: 999,
          is_bot: true,
          first_name: 'OG',
          username: 'OpenGenBot',
        } as unknown as BotResult<M>;
      return true as unknown as BotResult<M>;
    },
  };
  return { api, calls };
}

describe('Wallet ledger atomicity, concurrency & idempotency', () => {
  it('prevents negative balance and double-spend under 20 concurrent debits', async () => {
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());
    const { api } = makeBotApi();
    const app = createApp({
      db,
      api,
      fetch: noopFetch,
      clock,
      logger: createConsoleLogger('error'),
      superAdminIds: [1],
    });

    await app.users.upsertFromTelegram({ id: 1, firstName: 'Admin', isBootstrapSuperAdmin: true });
    await app.users.upsertFromTelegram({ id: 10, firstName: 'Buyer' });

    // Credit 100 Stars idempotently (re-credit with same key is a no-op)
    const c1 = await app.wallet.credit(10, 100, 'topup', 'topup-seed-1');
    const c2 = await app.wallet.credit(10, 100, 'topup', 'topup-seed-1');
    expect(c1.duplicate).toBe(false);
    expect(c2.duplicate).toBe(true);
    expect(await app.wallet.getBalance(10)).toBe(100);

    // 20 concurrent debits of 30 Stars each -> only 3 can succeed (90 spent, 10 left)
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) => app.wallet.debit(10, 30, 'purchase', `debit-race-${i}`)),
    );
    const succeeded = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected');
    expect(succeeded).toHaveLength(3);
    expect(failed).toHaveLength(17);
    expect(await app.wallet.getBalance(10)).toBe(10);

    // Ledger sequence numbers are strictly contiguous 1..4
    const history = await app.wallet.listHistory(10, 1, 20);
    expect(history.items.map((e) => e.seq)).toEqual([4, 3, 2, 1]);

    // Admin adjustment works & non-admin is rejected
    await expect(app.wallet.adminAdjust(10, 10, 50, 'hack')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    const adj = await app.wallet.adminAdjust(1, 10, 40, 'Support bonus');
    expect(adj.balanceAfter).toBe(50);

    await db.close();
  });
});

describe('Plans, subscriptions, quotas, promos & referrals', () => {
  it('enforces daily quotas, renews/upgrades plans, applies promos, and grants one-time referral rewards', async () => {
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock(1_735_689_600); // 2025-01-01T00:00:00Z
    await migrate(db, clock.now());
    const { api } = makeBotApi();
    const app = createApp({
      db,
      api,
      fetch: noopFetch,
      clock,
      logger: createConsoleLogger('error'),
      superAdminIds: [1],
    });

    await app.users.upsertFromTelegram({ id: 1, firstName: 'Admin', isBootstrapSuperAdmin: true });
    await app.users.upsertFromTelegram({ id: 10, firstName: 'Referrer' });
    await app.users.upsertFromTelegram({ id: 20, firstName: 'Invitee' });

    // Free plan entitlements & daily quota ceiling
    const freeEnt = await app.plans.getUserEntitlements(20);
    expect(freeEnt.plan.slug).toBe('free');
    expect(freeEnt.plan.dailyAiRequests).toBe(15);

    const q1 = await app.plans.consumeDailyQuota(20, 'ai_requests', 10);
    expect(q1).toEqual({ allowed: true, used: 10, limit: 15 });
    const q2 = await app.plans.consumeDailyQuota(20, 'ai_requests', 6);
    expect(q2.allowed).toBe(false);
    expect(q2.used).toBe(10);

    // Advance to next UTC day -> quota resets
    clock.advance(86_400);
    const q3 = await app.plans.consumeDailyQuota(20, 'ai_requests', 15);
    expect(q3).toEqual({ allowed: true, used: 15, limit: 15 });

    // Referral attribution (self-referral & circular ignored)
    const refCode = await app.referrals.getOrCreateCode(10);
    expect(await app.referrals.attributeFromStartParam(10, `ref_${refCode}`)).toBeNull();
    expect(await app.referrals.attributeFromStartParam(20, `ref_${refCode}`)).toBe(10);
    const invCode = await app.referrals.getOrCreateCode(20);
    expect(await app.referrals.attributeFromStartParam(10, `ref_${invCode}`)).toBeNull();

    // Admin creates a 20% promo code (max 1 use)
    const promo = await app.promos.createPromo(1, {
      code: 'SAVE20',
      discountType: 'percent',
      discountValue: 20,
      maxUses: 1,
    });
    expect(promo.code).toBe('SAVE20');

    // Invitee funds wallet (500 Stars) and buys Pro (250 Stars -> 200 Stars after 20% off)
    const publicPlans = await app.plans.listPublicPlans();
    const proPlan = publicPlans.find((p) => p.slug === 'pro')!;
    await app.wallet.credit(20, 500, 'topup', 'seed-buyer');

    const buy1 = await app.billing.purchasePlanWithWallet(20, proPlan.id, 'SAVE20');
    expect(buy1.order.finalAmount).toBe(200);
    expect(buy1.order.discountAmount).toBe(50);
    expect(await app.wallet.getBalance(20)).toBe(300);

    // Referrer received 10 fixed + 10% of 200 = 30 Stars
    expect(buy1.referralReward).toEqual({ referrerId: 10, rewardAmount: 30 });
    expect(await app.wallet.getBalance(10)).toBe(30);

    // Promo code max_uses=1 is now exhausted
    await expect(
      app.billing.purchasePlanWithWallet(20, proPlan.id, 'SAVE20'),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
    });

    // Renewing the same plan extends expiry by another 30 days, and does NOT double-grant referral reward
    const beforeRenew = await app.plans.getUserEntitlements(20);
    const buy2 = await app.billing.purchasePlanWithWallet(20, proPlan.id);
    expect(buy2.referralReward).toBeNull();
    expect(await app.wallet.getBalance(10)).toBe(30);
    const afterRenew = await app.plans.getUserEntitlements(20);
    expect(afterRenew.subscription!.expiresAt! - beforeRenew.subscription!.expiresAt!).toBe(
      proPlan.durationDays * 86_400,
    );

    await db.close();
  });
});

describe('Telegram Stars checkout, refunds, and off-by-default manual receipts', () => {
  it('handles Stars pre_checkout_query, idempotent successful_payment, Stars refund, wallet refund, and manual receipt toggle', async () => {
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());
    const { api, calls } = makeBotApi();
    const app = createApp({
      db,
      api,
      fetch: noopFetch,
      clock,
      logger: createConsoleLogger('error'),
      superAdminIds: [1],
    });

    await app.users.upsertFromTelegram({ id: 1, firstName: 'Admin', isBootstrapSuperAdmin: true });
    await app.users.upsertFromTelegram({ id: 30, firstName: 'StarsBuyer' });

    const proPlan = (await app.plans.listPublicPlans()).find((p) => p.slug === 'pro')!;

    // 1. Stars checkout sends XTR invoice
    const checkout = await app.billing.createStarsPlanCheckout(30, 30, proPlan.id, null, 'en');
    expect(checkout.activatedImmediately).toBe(false);
    const invCall = calls.find((c) => c.method === 'sendInvoice');
    expect(invCall?.params?.currency).toBe('XTR');
    expect(invCall?.params?.prices).toEqual([{ label: 'Pro Plan', amount: proPlan.priceStars }]);

    // 2. Tampered pre_checkout_query (wrong amount) is rejected
    const badPre = await app.billing.handlePreCheckoutQuery({
      id: 'pq_bad',
      from: { id: 30, is_bot: false, first_name: 'StarsBuyer' },
      currency: 'XTR',
      total_amount: 1,
      invoice_payload: checkout.order.invoicePayload,
    });
    expect(badPre.ok).toBe(false);

    // 3. Valid pre_checkout_query is approved
    const goodPre = await app.billing.handlePreCheckoutQuery({
      id: 'pq_ok',
      from: { id: 30, is_bot: false, first_name: 'StarsBuyer' },
      currency: 'XTR',
      total_amount: proPlan.priceStars,
      invoice_payload: checkout.order.invoicePayload,
    });
    expect(goodPre.ok).toBe(true);

    // 4. successful_payment activates subscription; duplicate replay is a no-op
    const sp = {
      currency: 'XTR',
      total_amount: proPlan.priceStars,
      invoice_payload: checkout.order.invoicePayload,
      telegram_payment_charge_id: 'tg_charge_abc',
      provider_payment_charge_id: 'prov_1',
    };
    const p1 = await app.billing.handleSuccessfulPayment(30, sp);
    const p2 = await app.billing.handleSuccessfulPayment(30, sp);
    expect(p1.duplicate).toBe(false);
    expect(p2.duplicate).toBe(true);
    expect((await app.plans.getUserEntitlements(30)).plan.slug).toBe('pro');

    // 5. Stars refund calls refundStarPayment, revokes Pro subscription back to Free, and blocks double refund
    const refunded = await app.billing.refundOrder(1, checkout.order.id, 'stars');
    expect(refunded.status).toBe('refunded');
    expect(calls.some((c) => c.method === 'refundStarPayment')).toBe(true);
    expect((await app.plans.getUserEntitlements(30)).plan.slug).toBe('free');
    await expect(app.billing.refundOrder(1, checkout.order.id, 'wallet')).rejects.toMatchObject({
      code: 'CONFLICT',
    });

    // 6. Optional manual receipts are OFF by default
    expect((await app.billing.getManualReceiptsConfig()).enabled).toBe(false);
    await expect(
      app.billing.submitReceipt(30, { amount: 100, referenceText: 'TX-12345' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // Super admin enables manual receipts -> user submits -> concurrent approve only succeeds once
    await app.billing.setManualReceiptsEnabled(1, true);
    const rcpt = await app.billing.submitReceipt(30, {
      amount: 120,
      referenceText: 'CARD-REF-9988',
      fileId: 'photo_file_1',
    });
    const [a1, a2] = await Promise.allSettled([
      app.billing.approveReceipt(1, rcpt.id, 'verified'),
      app.billing.approveReceipt(1, rcpt.id, 'duplicate click'),
    ]);
    expect([a1.status, a2.status].sort()).toEqual(['fulfilled', 'rejected']);
    expect(await app.wallet.getBalance(30)).toBe(120);

    // Wallet refund test on a wallet-paid order
    const walletBuy = await app.billing.purchasePlanWithWallet(
      30,
      (
        await app.plans.createPlan(1, {
          slug: 'mini',
          nameEn: 'Mini',
          nameFa: 'مینی',
          priceStars: 100,
          durationDays: 15,
          maxChannels: 2,
          maxSourcesPerChannel: 5,
          dailyAiRequests: 50,
          dailyPosts: 25,
        })
      ).id,
    );
    expect(await app.wallet.getBalance(30)).toBe(20);
    await app.billing.refundOrder(1, walletBuy.order.id, 'wallet', 'User changed mind');
    expect(await app.wallet.getBalance(30)).toBe(120);

    await db.close();
  });
});
