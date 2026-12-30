import {
  type BotApi,
  type BotMethod,
  type BotParams,
  type BotResult,
  createApp,
  createConsoleLogger,
  migrate,
} from '@channel-pilot/core';
import type { Update } from '@grammyjs/types';
import { describe, expect, it } from 'vitest';
import { SqliteDriver } from '../../node/src/drivers/sqlite.js';

interface RecordedCall {
  method: string;
  params: Record<string, unknown> | undefined;
}

function createFakeBotApi() {
  const calls: RecordedCall[] = [];
  let nextMsgId = 100;
  const api: BotApi = {
    async call<M extends BotMethod>(method: M, params?: BotParams<M>): Promise<BotResult<M>> {
      calls.push({ method: String(method), params: params as Record<string, unknown> | undefined });
      if (method === 'sendMessage') {
        return { message_id: nextMsgId++ } as unknown as BotResult<M>;
      }
      return true as unknown as BotResult<M>;
    },
  };
  return { api, calls };
}

function msgUpdate(updateId: number, userId: number, text: string, firstName = 'Sara'): Update {
  return {
    update_id: updateId,
    message: {
      message_id: updateId,
      date: 1_700_000_000,
      chat: { id: userId, type: 'private', first_name: firstName },
      from: { id: userId, is_bot: false, first_name: firstName, language_code: 'en' },
      text,
    },
  };
}

function cbUpdate(updateId: number, userId: number, messageId: number, data: string): Update {
  return {
    update_id: updateId,
    callback_query: {
      id: `cb_${updateId}`,
      from: { id: userId, is_bot: false, first_name: 'Sara' },
      chat_instance: 'ci',
      data,
      message: {
        message_id: messageId,
        date: 1_700_000_000,
        chat: { id: userId, type: 'private', first_name: 'Sara' },
        text: 'panel',
      },
    },
  };
}

const noopFetch = async () => {
  throw new Error('fetch not expected in bot-flows test');
};

describe('bot UI flows, edit-in-place panel & RBAC', () => {
  it('onboards a user, edits in place on every click, and denies admin routes to standard users', async () => {
    const db = new SqliteDriver(':memory:');
    await migrate(db, 1_700_000_000);
    const { api, calls } = createFakeBotApi();
    const app = createApp({
      db,
      api,
      fetch: noopFetch,
      logger: createConsoleLogger('error'),
      superAdminIds: [1],
    });

    // 1. /start -> sends ONE onboarding panel (message_id = 100)
    await app.handleUpdate(msgUpdate(1, 200, '/start'));
    const sendsAfterStart = calls.filter((c) => c.method === 'sendMessage');
    expect(sendsAfterStart).toHaveLength(1);
    expect(sendsAfterStart[0]?.params?.text).toContain('Welcome to ChannelPilot');

    // Duplicate update_id is ignored
    const dup = await app.handleUpdate(msgUpdate(1, 200, '/start'));
    expect(dup.deduplicated).toBe(true);
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(1);

    // 2. User selects Persian -> edits message 100 in place, never sends a second message
    await app.handleUpdate(cbUpdate(2, 200, 100, 'lang:fa'));
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(1);
    const edit1 = calls.find((c) => c.method === 'editMessageText');
    expect(edit1?.params?.message_id).toBe(100);
    expect(edit1?.params?.text).toContain('سلام، Sara');

    // 3. Navigate account -> settings -> help -> home: still only ONE sendMessage ever!
    await app.handleUpdate(cbUpdate(3, 200, 100, 'account'));
    await app.handleUpdate(cbUpdate(4, 200, 100, 'settings'));
    await app.handleUpdate(cbUpdate(5, 200, 100, 'help'));
    await app.handleUpdate(cbUpdate(6, 200, 100, 'home'));
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(1);
    expect(calls.filter((c) => c.method === 'editMessageText')).toHaveLength(5);

    // 4. Forged admin callback by standard user is rejected and does NOT enqueue a job
    await app.handleUpdate(cbUpdate(7, 200, 100, 'admin:ping'));
    const lastAnswer = [...calls].reverse().find((c) => c.method === 'answerCallbackQuery');
    expect(lastAnswer?.params?.show_alert).toBe(true);
    expect((await app.jobs.stats()).queued).toBe(0);

    // 5. Banned user is blocked
    await app.users.setBanned(200, true, 'spam');
    await app.handleUpdate(cbUpdate(8, 200, 100, 'home'));
    const bannedAnswer = [...calls].reverse().find((c) => c.method === 'answerCallbackQuery');
    expect(bannedAnswer?.params?.show_alert).toBe(true);

    await db.close();
  });

  it('allows super_admin to open dashboard, enqueue ping job, and execute it via worker tick', async () => {
    const db = new SqliteDriver(':memory:');
    await migrate(db, 1_700_000_000);
    const { api, calls } = createFakeBotApi();
    const app = createApp({
      db,
      api,
      fetch: noopFetch,
      logger: createConsoleLogger('error'),
      superAdminIds: [1],
    });

    await app.handleUpdate(msgUpdate(10, 1, '/start', 'Admin'));
    await app.handleUpdate(cbUpdate(11, 1, 100, 'lang:en'));
    await app.handleUpdate(cbUpdate(12, 1, 100, 'admin:ping'));

    expect((await app.jobs.stats()).queued).toBe(1);

    const tick = await app.tickJobs();
    expect(tick.completed).toBe(1);

    const audit = await app.audit.recent(10);
    expect(audit.map((a) => a.action)).toContain('admin.enqueue_ping');
    expect(audit.map((a) => a.action)).toContain('system.ping.completed');

    // Still edited in place
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(1);
    await db.close();
  });
});
