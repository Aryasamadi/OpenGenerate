import type { Update } from '@grammyjs/types';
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

interface RecordedCall {
  method: string;
  params: Record<string, unknown> | undefined;
}

function createMockBot() {
  const calls: RecordedCall[] = [];
  let nextMsgId = 100;
  const api: BotApi = {
    async call<M extends BotMethod>(method: M, params?: BotParams<M>): Promise<BotResult<M>> {
      const m = String(method);
      const p = params as Record<string, unknown> | undefined;
      calls.push({ method: m, params: p });
      if (m === 'sendMessage') return { message_id: nextMsgId++ } as unknown as BotResult<M>;
      if (m === 'getMe') {
        return {
          id: 999,
          is_bot: true,
          first_name: 'OpenGenerate',
          username: 'OpenGenBot',
        } as unknown as BotResult<M>;
      }
      return true as unknown as BotResult<M>;
    },
  };
  return { api, calls };
}

let seq = 5000;
function msg(userId: number, text: string, firstName = 'User'): Update {
  const id = ++seq;
  return {
    update_id: id,
    message: {
      message_id: id,
      date: 1_700_000_000,
      chat: { id: userId, type: 'private', first_name: firstName },
      from: { id: userId, is_bot: false, first_name: firstName, language_code: 'en' },
      text,
    },
  };
}

function cb(userId: number, messageId: number, data: string, firstName = 'User'): Update {
  const id = ++seq;
  return {
    update_id: id,
    callback_query: {
      id: `cb_${id}`,
      from: { id: userId, is_bot: false, first_name: firstName },
      chat_instance: 'ci',
      data,
      message: {
        message_id: messageId,
        date: 1_700_000_000,
        chat: { id: userId, type: 'private', first_name: firstName },
        text: 'panel',
      },
    },
  };
}

const noopFetch = async () => {
  throw new Error('fetch not expected');
};

describe('Phase 2 end-to-end Telegram monetization UI flows', () => {
  it('runs referral deep-link -> promo code dialog -> Stars checkout -> pre_checkout_query -> successful_payment -> referrer notification', async () => {
    const db = new SqliteDriver(':memory:');
    await migrate(db, 1_700_000_000);
    const { api, calls } = createMockBot();
    const app = createApp({
      db,
      api,
      fetch: noopFetch,
      logger: createConsoleLogger('error'),
      superAdminIds: [1],
    });

    // Admin & Referrer onboard
    await app.handleUpdate(msg(1, '/start', 'Admin'));
    await app.handleUpdate(cb(1, 100, 'lang:en', 'Admin'));
    await app.handleUpdate(msg(10, '/start', 'Neda'));
    await app.handleUpdate(cb(10, 101, 'lang:fa', 'Neda'));

    // Referrer opens Referrals screen to get code
    await app.handleUpdate(cb(10, 101, 'bil:ref', 'Neda'));
    const refCode = await app.referrals.getOrCreateCode(10);
    const refEdit = [...calls]
      .reverse()
      .find((c) => c.method === 'editMessageText' && c.params?.chat_id === 10);
    expect(String(refEdit?.params?.text)).toContain(`https://t.me/OpenGenBot?start=ref_${refCode}`);

    // Admin creates promo code WELCOME50 (50 Stars fixed discount) via UI
    await app.handleUpdate(cb(1, 100, 'adm:pra', 'Admin'));
    await app.handleUpdate(msg(1, 'WELCOME50 | fixed | 50 | 10 | 30', 'Admin'));

    // New buyer joins via referral deep-link and chooses English
    await app.handleUpdate(msg(20, `/start ref_${refCode}`, 'Sam'));
    await app.handleUpdate(cb(20, 103, 'lang:en', 'Sam'));
    expect((await app.users.getById(20))?.referredBy).toBe(10);

    // Buyer opens Plans -> selects Pro (250 Stars) -> applies WELCOME50 -> taps Pay with Stars
    const proPlan = (await app.plans.listPublicPlans()).find((p) => p.slug === 'pro')!;
    await app.handleUpdate(cb(20, 103, 'sub', 'Sam'));
    await app.handleUpdate(cb(20, 103, 'bil:plans', 'Sam'));
    await app.handleUpdate(cb(20, 103, `bil:plan:${proPlan.id}`, 'Sam'));
    await app.handleUpdate(cb(20, 103, `bil:prm:${proPlan.id}`, 'Sam'));
    await app.handleUpdate(msg(20, 'WELCOME50', 'Sam'));
    await app.handleUpdate(cb(20, 104, `bil:pay:s:${proPlan.id}`, 'Sam'));

    const invoiceCall = calls.find((c) => c.method === 'sendInvoice');
    expect(invoiceCall?.params?.currency).toBe('XTR');
    expect(invoiceCall?.params?.prices).toEqual([{ label: 'Pro Plan', amount: 200 }]);
    const invoicePayload = String(invoiceCall?.params?.payload);

    // Telegram sends pre_checkout_query -> approved
    await app.handleUpdate({
      update_id: ++seq,
      pre_checkout_query: {
        id: 'pq_e2e_1',
        from: { id: 20, is_bot: false, first_name: 'Sam' },
        currency: 'XTR',
        total_amount: 200,
        invoice_payload: invoicePayload,
      },
    });
    const preAns = calls.find((c) => c.method === 'answerPreCheckoutQuery');
    expect(preAns?.params?.ok).toBe(true);

    // Telegram sends successful_payment -> activates Pro & rewards Neda (+30 Stars) with Persian notice
    await app.handleUpdate({
      update_id: ++seq,
      message: {
        message_id: ++seq,
        date: 1_700_000_010,
        chat: { id: 20, type: 'private', first_name: 'Sam' },
        from: { id: 20, is_bot: false, first_name: 'Sam' },
        successful_payment: {
          currency: 'XTR',
          total_amount: 200,
          invoice_payload: invoicePayload,
          telegram_payment_charge_id: 'tg_chg_e2e_1',
          provider_payment_charge_id: 'prov_e2e_1',
        },
      },
    });

    expect((await app.plans.getUserEntitlements(20)).plan.slug).toBe('pro');
    expect(await app.wallet.getBalance(10)).toBe(30);
    const refNotice = calls.find(
      (c) =>
        c.method === 'sendMessage' &&
        c.params?.chat_id === 10 &&
        String(c.params?.text).includes('پاداش دعوت دوستان'),
    );
    expect(refNotice).toBeDefined();

    // /paysupport command works (Telegram Stars requirement)
    await app.handleUpdate(msg(20, '/paysupport', 'Sam'));
    const paySup = [...calls]
      .reverse()
      .find((c) => c.method === 'sendMessage' && c.params?.chat_id === 20);
    expect(String(paySup?.params?.text)).toContain('Billing & Payment Support');

    await db.close();
  });

  it('supports Admin Billing UI: enable manual receipts, photo receipt submission, approval, and wallet adjust', async () => {
    const db = new SqliteDriver(':memory:');
    await migrate(db, 1_700_000_000);
    const { api, calls } = createMockBot();
    const app = createApp({
      db,
      api,
      fetch: noopFetch,
      logger: createConsoleLogger('error'),
      superAdminIds: [1],
    });

    await app.handleUpdate(msg(1, '/start', 'Admin'));
    await app.handleUpdate(cb(1, 100, 'lang:en', 'Admin'));
    await app.handleUpdate(msg(50, '/start', 'Omid'));
    await app.handleUpdate(cb(50, 101, 'lang:fa', 'Omid'));

    // Admin enables manual receipts
    await app.handleUpdate(cb(1, 100, 'adm:bil', 'Admin'));
    await app.handleUpdate(cb(1, 100, 'adm:rcm', 'Admin'));
    expect((await app.billing.getManualReceiptsConfig()).enabled).toBe(true);

    // User submits wallet top-up manual receipt as a photo with caption
    await app.handleUpdate(cb(50, 101, 'bil:subr:0', 'Omid'));
    await app.handleUpdate({
      update_id: ++seq,
      message: {
        message_id: ++seq,
        date: 1_700_000_020,
        chat: { id: 50, type: 'private', first_name: 'Omid' },
        from: { id: 50, is_bot: false, first_name: 'Omid' },
        caption: '150 | BANK-REF-4455',
        photo: [{ file_id: 'photo_123', file_unique_id: 'u1', width: 800, height: 600 }],
      },
    });

    expect((await app.billing.summary()).pendingReceipts).toBe(1);

    // Admin reviews & approves receipt #1 -> Omid receives +150 Stars and Persian approval notice
    await app.handleUpdate(cb(1, 100, 'adm:rcl:p:1', 'Admin'));
    await app.handleUpdate(cb(1, 100, 'adm:rcv:1', 'Admin'));
    await app.handleUpdate(cb(1, 100, 'adm:rca:1', 'Admin'));

    expect(await app.wallet.getBalance(50)).toBe(150);
    const approvalNotice = calls.find(
      (c) =>
        c.method === 'sendMessage' &&
        c.params?.chat_id === 50 &&
        String(c.params?.text).includes('رسید #1 تأیید شد'),
    );
    expect(approvalNotice).toBeDefined();

    // Admin adjusts Omid's wallet via User Detail dialog (+50)
    await app.handleUpdate(cb(1, 100, 'adm:uw:50', 'Admin'));
    await app.handleUpdate(msg(1, '+50 | Loyalty gift', 'Admin'));
    expect(await app.wallet.getBalance(50)).toBe(200);

    await db.close();
  });
});
