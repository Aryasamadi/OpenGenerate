import type { Update } from '@grammyjs/types';
import {
  ALL_MESSAGE_KEYS,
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

function createMockBot(
  custom: Partial<Record<string, (p?: Record<string, unknown>) => unknown>> = {},
) {
  const calls: RecordedCall[] = [];
  let nextMsgId = 100;
  const api: BotApi = {
    async call<M extends BotMethod>(method: M, params?: BotParams<M>): Promise<BotResult<M>> {
      const m = String(method);
      const p = params as Record<string, unknown> | undefined;
      calls.push({ method: m, params: p });
      if (custom[m]) return (await custom[m]!(p)) as BotResult<M>;
      if (m === 'sendMessage') return { message_id: nextMsgId++ } as unknown as BotResult<M>;
      return true as unknown as BotResult<M>;
    },
  };
  return { api, calls };
}

let seq = 1000;
function msg(userId: number, text: string, firstName = 'User', username?: string): Update {
  const id = ++seq;
  return {
    update_id: id,
    message: {
      message_id: id,
      date: 1_700_000_000,
      chat: { id: userId, type: 'private', first_name: firstName, username },
      from: { id: userId, is_bot: false, first_name: firstName, username, language_code: 'en' },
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

describe('Phase 1 end-to-end Telegram bot flows', () => {
  it('runs complete support ticket flow (user opens -> admin replies -> user notified in Persian -> closes)', async () => {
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

    // Onboard admin (EN) and user (FA)
    await app.handleUpdate(msg(1, '/start', 'Boss', 'boss'));
    await app.handleUpdate(cb(1, 100, 'lang:en', 'Boss'));
    await app.handleUpdate(msg(20, '/start', 'Reza', 'reza'));
    await app.handleUpdate(cb(20, 101, 'lang:fa', 'Reza'));

    // User opens Support -> New Request -> Subject -> Body
    await app.handleUpdate(cb(20, 101, 'sup:l:1', 'Reza'));
    await app.handleUpdate(cb(20, 101, 'sup:n', 'Reza'));
    await app.handleUpdate(msg(20, 'کمک برای اتصال کانال', 'Reza', 'reza'));
    await app.handleUpdate(msg(20, 'چطور ربات را به کانال اضافه کنم؟', 'Reza', 'reza'));

    const statsAfterCreate = await app.support.stats();
    expect(statsAfterCreate.open).toBe(1);

    // Admin opens Open Tickets -> inspects #1 -> clicks Reply -> sends answer
    await app.handleUpdate(cb(1, 100, 'adm:tl:o:1', 'Boss'));
    await app.handleUpdate(cb(1, 100, 'adm:tv:1', 'Boss'));
    await app.handleUpdate(cb(1, 100, 'adm:tr:1', 'Boss'));
    await app.handleUpdate(msg(1, 'Add the bot as admin in your channel.', 'Boss', 'boss'));

    // User received a Persian notification with deep-link button sup:v:1
    const userNotifications = calls.filter(
      (c) =>
        c.method === 'sendMessage' &&
        c.params?.chat_id === 20 &&
        String(c.params?.text).includes('پاسخ جدید برای تیکت پشتیبانی #1'),
    );
    expect(userNotifications).toHaveLength(1);

    // User clicks deep-link & closes ticket
    await app.handleUpdate(cb(20, 101, 'sup:c:1', 'Reza'));
    expect((await app.support.stats()).closed).toBe(1);

    await db.close();
  });

  it('enforces language-specific mandatory channel added via Admin UI and unlocks on Verify', async () => {
    const db = new SqliteDriver(':memory:');
    await migrate(db, 1_700_000_000);

    let joined = false;
    const { api, calls } = createMockBot({
      getChat: () => ({ id: -100777, title: 'کانال رسمی', username: 'og_fa', type: 'channel' }),
      getChatMember: () => ({ status: joined ? 'member' : 'left' }),
    });
    const app = createApp({
      db,
      api,
      fetch: noopFetch,
      logger: createConsoleLogger('error'),
      superAdminIds: [1],
    });

    // Admin adds Persian-only mandatory channel through UI dialog
    await app.handleUpdate(msg(1, '/start', 'Boss'));
    await app.handleUpdate(cb(1, 100, 'lang:en', 'Boss'));
    await app.handleUpdate(cb(1, 100, 'adm:ma', 'Boss'));
    await app.handleUpdate(cb(1, 100, 'adm:mas:fa', 'Boss'));
    await app.handleUpdate(msg(1, '@og_fa', 'Boss'));

    expect(await app.mandatoryChannels.countActive()).toBe(1);

    // Persian user completes onboarding -> immediately shown Mandatory Channel gate!
    await app.handleUpdate(msg(30, '/start', 'Mina'));
    const minaPanel = calls.filter(
      (c) => c.method === 'sendMessage' && c.params?.chat_id === 30,
    )[0];
    expect(minaPanel).toBeDefined();

    await app.handleUpdate(cb(30, 102, 'lang:fa', 'Mina'));
    const gateEdit = [...calls]
      .reverse()
      .find((c) => c.method === 'editMessageText' && c.params?.chat_id === 30);
    expect(String(gateEdit?.params?.text)).toContain('عضویت اجباری');

    // Taps Verify before joining -> still gated with alert
    await app.handleUpdate(cb(30, 102, 'mship:check', 'Mina'));
    const deniedAlert = [...calls].reverse().find((c) => c.method === 'answerCallbackQuery');
    expect(deniedAlert?.params?.show_alert).toBe(true);

    // Joins channel and taps Verify -> enters Home edited in place
    joined = true;
    await app.handleUpdate(cb(30, 102, 'mship:check', 'Mina'));
    const homeEdit = [...calls]
      .reverse()
      .find((c) => c.method === 'editMessageText' && c.params?.chat_id === 30);
    expect(String(homeEdit?.params?.text)).toContain('سلام، Mina');

    await db.close();
  });

  it('supports Admin User Management (search, promote, ban with reason, unban) and Live UI Text Editor', async () => {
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

    // Seed admin + user 40
    await app.handleUpdate(msg(1, '/start', 'Boss', 'boss'));
    await app.handleUpdate(cb(1, 100, 'lang:en', 'Boss'));
    await app.handleUpdate(msg(40, '/start', 'Dara', 'dara_ch'));
    await app.handleUpdate(cb(40, 101, 'lang:fa', 'Dara'));

    // Admin searches @dara_ch -> promotes to channel_admin -> bans with reason -> unbans
    await app.handleUpdate(cb(1, 100, 'adm:us', 'Boss'));
    await app.handleUpdate(msg(1, '@dara_ch', 'Boss', 'boss'));
    await app.handleUpdate(cb(1, 102, 'adm:ur:40:c', 'Boss'));
    expect((await app.users.getById(40))?.role).toBe('channel_admin');

    await app.handleUpdate(cb(1, 102, 'adm:ub:40', 'Boss'));
    await app.handleUpdate(msg(1, 'violated rules', 'Boss', 'boss'));
    expect((await app.users.getById(40))?.isBanned).toBe(true);
    expect((await app.users.getById(40))?.banReason).toBe('violated rules');

    await app.handleUpdate(cb(1, 103, 'adm:uu:40', 'Boss'));
    expect((await app.users.getById(40))?.isBanned).toBe(false);

    // Admin toggles Global Automation OFF
    await app.handleUpdate(cb(1, 103, 'adm:auto', 'Boss'));
    expect(await app.platformSettings.isGlobalAutomationEnabled()).toBe(false);

    // Admin edits `home_title` for Persian: rejects invalid HTML first, then saves valid HTML
    const homeTitleIdx = ALL_MESSAGE_KEYS.indexOf('home_title');
    await app.handleUpdate(cb(1, 103, `adm:xe:fa:a:1:${homeTitleIdx}`, 'Boss'));
    await app.handleUpdate(msg(1, '<script>bad</script>', 'Boss', 'boss'));
    // Still in edit dialog because of validation error -> send valid HTML now
    await app.handleUpdate(msg(1, '🌟 <b>اوپن‌جنریت سفارشی</b>', 'Boss', 'boss'));

    // User 40 clicks Home -> sees live custom Persian title immediately!
    await app.handleUpdate(cb(40, 101, 'home', 'Dara'));
    const userHomeEdit = [...calls]
      .reverse()
      .find((c) => c.method === 'editMessageText' && c.params?.chat_id === 40);
    expect(String(userHomeEdit?.params?.text)).toContain('🌟 <b>اوپن‌جنریت سفارشی</b>');

    // Admin resets `home_title` back to default
    await app.handleUpdate(cb(1, 105, `adm:xr:fa:a:1:${homeTitleIdx}`, 'Boss'));
    await app.handleUpdate(cb(40, 101, 'home', 'Dara'));
    const restoredEdit = [...calls]
      .reverse()
      .find((c) => c.method === 'editMessageText' && c.params?.chat_id === 40);
    expect(String(restoredEdit?.params?.text)).toContain('OpenGenerate');

    // Admin views paginated audit log
    await app.handleUpdate(cb(1, 105, 'adm:aud:1', 'Boss'));
    const auditEdit = [...calls]
      .reverse()
      .find((c) => c.method === 'editMessageText' && c.params?.chat_id === 1);
    expect(String(auditEdit?.params?.text)).toContain('Audit Log');

    await db.close();
  });
});
