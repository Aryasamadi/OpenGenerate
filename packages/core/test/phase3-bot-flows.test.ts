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

let seq = 8000;
function msg(userId: number, text: string, firstName = 'User'): Update {
  const id = ++seq;
  return {
    update_id: id,
    message: {
      message_id: id,
      date: 1_700_000_000,
      chat: { id: userId, type: 'private', first_name: firstName },
      from: { id: userId, is_bot: false, first_name: firstName },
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

describe('Phase 3 end-to-end Telegram channel management UI flows', () => {
  it('registers private channel via forwarded media post, configures settings, handles my_chat_member alert, and transfers ownership', async () => {
    const db = new SqliteDriver(':memory:');
    await migrate(db, 1_700_000_000);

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
            first_name: 'OG',
            username: 'OpenGenBot',
          } as unknown as BotResult<M>;
        }
        if (m === 'getChat') {
          return {
            id: -100555,
            type: 'channel',
            title: 'Private Alpha',
          } as unknown as BotResult<M>;
        }
        if (m === 'getChatMember') {
          const uid = Number(p?.user_id);
          if (uid === 999)
            return {
              status: 'administrator',
              can_post_messages: true,
              can_edit_messages: true,
            } as unknown as BotResult<M>;
          if (uid === 10) return { status: 'creator' } as unknown as BotResult<M>;
          if (uid === 20)
            return { status: 'administrator', can_post_messages: true } as unknown as BotResult<M>;
          return { status: 'left' } as unknown as BotResult<M>;
        }
        return true as unknown as BotResult<M>;
      },
    };

    const app = createApp({
      db,
      api,
      fetch: noopFetch,
      logger: createConsoleLogger('error'),
      superAdminIds: [1],
    });

    // Onboard Owner A (FA), Admin B (EN), and Super Admin (EN)
    await app.handleUpdate(msg(1, '/start', 'Boss'));
    await app.handleUpdate(cb(1, 100, 'lang:en', 'Boss'));
    await app.handleUpdate(msg(10, '/start', 'Parsa'));
    await app.handleUpdate(cb(10, 101, 'lang:fa', 'Parsa'));
    await app.handleUpdate(msg(20, '/start', 'Lina'));
    await app.handleUpdate(cb(20, 102, 'lang:en', 'Lina'));

    // Owner A opens My Channels -> Register Channel -> forwards a photo post from private channel (no text!)
    await app.handleUpdate(cb(10, 101, 'channels', 'Parsa'));
    await app.handleUpdate(cb(10, 101, 'ch:add', 'Parsa'));
    await app.handleUpdate({
      update_id: ++seq,
      message: {
        message_id: ++seq,
        date: 1_700_000_005,
        chat: { id: 10, type: 'private', first_name: 'Parsa' },
        from: { id: 10, is_bot: false, first_name: 'Parsa' },
        photo: [{ file_id: 'p1', file_unique_id: 'u1', width: 200, height: 200 }],
        forward_origin: {
          type: 'channel',
          date: 1_700_000_001,
          chat: { id: -100555, type: 'channel', title: 'Private Alpha' },
          message_id: 77,
        },
      },
    });

    const listA = await app.channels.listUserChannels(10);
    expect(listA.total).toBe(1);
    const chId = listA.items[0]!.id;

    // Owner A configures timezone, quiet hours, and topics through dialogs
    await app.handleUpdate(cb(10, 103, `ch:tz:${chId}`, 'Parsa'));
    await app.handleUpdate(msg(10, 'Asia/Tehran', 'Parsa'));
    await app.handleUpdate(cb(10, 104, `ch:qh:${chId}`, 'Parsa'));
    await app.handleUpdate(msg(10, '23-7', 'Parsa'));
    await app.handleUpdate(cb(10, 105, `ch:tp:${chId}`, 'Parsa'));
    await app.handleUpdate(msg(10, 'AI, Fintech', 'Parsa'));

    const configured = await app.channels.getChannelForActor(10, chId);
    expect(configured.timezone).toBe('Asia/Tehran');
    expect(configured.quietHoursStart).toBe(23);
    expect(configured.quietHoursEnd).toBe(7);
    expect(configured.contentConfig.topics).toEqual(['AI', 'Fintech']);

    // Real-time my_chat_member rights loss alerts Owner A in Persian!
    await app.handleUpdate({
      update_id: ++seq,
      my_chat_member: {
        chat: { id: -100555, type: 'channel', title: 'Private Alpha' },
        from: { id: 10, is_bot: false, first_name: 'Parsa' },
        date: 1_700_000_020,
        old_chat_member: {
          status: 'administrator',
          user: { id: 999, is_bot: true, first_name: 'OG' },
          can_be_edited: false,
          is_anonymous: false,
          can_manage_chat: true,
          can_delete_messages: false,
          can_manage_video_chats: false,
          can_restrict_members: false,
          can_promote_members: false,
          can_change_info: false,
          can_invite_users: false,
          can_post_stories: false,
          can_edit_stories: false,
          can_delete_stories: false,
          can_post_messages: true,
        },
        new_chat_member: { status: 'left', user: { id: 999, is_bot: true, first_name: 'OG' } },
      },
    });
    const lostAlert = calls.find(
      (c) =>
        c.method === 'sendMessage' &&
        c.params?.chat_id === 10 &&
        String(c.params?.text).includes('از دست رفتن دسترسی کانال'),
    );
    expect(lostAlert).toBeDefined();

    // Owner A issues transfer token via UI -> extract token -> Admin B redeems it via UI
    await app.handleUpdate(cb(10, 106, `ch:trn:${chId}`, 'Parsa'));
    const tokenEdit = [...calls]
      .reverse()
      .find((c) => c.method === 'editMessageText' && c.params?.chat_id === 10);
    const tokenMatch = /(ogt_[A-Za-z0-9_-]+)/.exec(String(tokenEdit?.params?.text));
    expect(tokenMatch).not.toBeNull();
    const rawToken = tokenMatch![1]!;

    await app.handleUpdate(cb(20, 102, 'ch:clm', 'Lina'));
    await app.handleUpdate(msg(20, rawToken, 'Lina'));

    expect((await app.channels.getChannelForActor(20, chId)).ownerUserId).toBe(20);
    const transferNotice = calls.find(
      (c) =>
        c.method === 'sendMessage' &&
        c.params?.chat_id === 10 &&
        String(c.params?.text).includes('مالکیت کانال'),
    );
    expect(transferNotice).toBeDefined();

    // Super admin lists channels & issues a recovery token
    await app.handleUpdate(cb(1, 100, 'adm:chl:x:1', 'Boss'));
    await app.handleUpdate(cb(1, 100, `adm:chrec:${chId}`, 'Boss'));
    const recEdit = [...calls]
      .reverse()
      .find((c) => c.method === 'editMessageText' && c.params?.chat_id === 1);
    expect(String(recEdit?.params?.text)).toContain('ogr_');

    await db.close();
  });
});
