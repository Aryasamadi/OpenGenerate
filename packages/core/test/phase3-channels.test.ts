import {
  type BotApi,
  type BotMethod,
  type BotParams,
  type BotResult,
  createApp,
  createConsoleLogger,
  isValidTimezone,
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

interface MockChannelState {
  id: number;
  type: 'channel' | 'supergroup';
  title: string;
  username?: string;
  linked_chat_id?: number;
  members: Map<number, Record<string, unknown>>;
}

function makeTelegramMock(channels: Map<string | number, MockChannelState>, botId = 999) {
  const api: BotApi = {
    async call<M extends BotMethod>(method: M, params?: BotParams<M>): Promise<BotResult<M>> {
      const m = String(method);
      const p = params as Record<string, unknown> | undefined;
      if (m === 'getMe') {
        return {
          id: botId,
          is_bot: true,
          first_name: 'OG',
          username: 'OpenGenBot',
        } as unknown as BotResult<M>;
      }
      if (m === 'getChat') {
        const key = p?.chat_id as string | number;
        const ch = channels.get(key) ?? channels.get(Number(key));
        if (!ch) throw new Error('Bad Request: chat not found');
        return {
          id: ch.id,
          type: ch.type,
          title: ch.title,
          username: ch.username,
          linked_chat_id: ch.linked_chat_id,
        } as unknown as BotResult<M>;
      }
      if (m === 'getChatMember') {
        const key = p?.chat_id as string | number;
        const ch = channels.get(key) ?? channels.get(Number(key));
        if (!ch) throw new Error('Bad Request: chat not found');
        const uid = Number(p?.user_id);
        return (ch.members.get(uid) ?? { status: 'left' }) as unknown as BotResult<M>;
      }
      return true as unknown as BotResult<M>;
    },
  };
  return api;
}

describe('ChannelService: verification, quotas, settings, my_chat_member & ownership security', () => {
  it('enforces chat type, live user & bot permissions, plan quotas, and settings validation', async () => {
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());

    const ch1: MockChannelState = {
      id: -1001001,
      type: 'channel',
      title: 'Tech Daily',
      username: 'tech_daily',
      linked_chat_id: -1009001,
      members: new Map([
        [
          999,
          {
            status: 'administrator',
            can_post_messages: true,
            can_edit_messages: true,
            can_delete_messages: false,
          },
        ],
        [10, { status: 'creator' }],
        [20, { status: 'member' }],
      ]),
    };
    const ch2: MockChannelState = {
      id: -1001002,
      type: 'channel',
      title: 'Second Channel',
      username: 'second_ch',
      members: new Map([
        [999, { status: 'administrator', can_post_messages: true }],
        [10, { status: 'creator' }],
      ]),
    };
    const groupChat: MockChannelState = {
      id: -1002001,
      type: 'supergroup',
      title: 'Not A Channel',
      members: new Map([
        [999, { status: 'administrator' }],
        [10, { status: 'creator' }],
      ]),
    };

    const map = new Map<string | number, MockChannelState>([
      ['@tech_daily', ch1],
      [-1001001, ch1],
      ['@second_ch', ch2],
      [-1001002, ch2],
      [-1002001, groupChat],
    ]);

    const app = createApp({
      db,
      api: makeTelegramMock(map),
      fetch: noopFetch,
      clock,
      logger: createConsoleLogger('error'),
      superAdminIds: [1],
    });

    await app.users.upsertFromTelegram({ id: 1, firstName: 'Admin', isBootstrapSuperAdmin: true });
    await app.users.upsertFromTelegram({ id: 10, firstName: 'Owner' });
    await app.users.upsertFromTelegram({ id: 20, firstName: 'Outsider' });

    // Rejects supergroup
    await expect(app.channels.registerChannel(10, -1002001)).rejects.toMatchObject({
      code: 'VALIDATION',
    });

    // Rejects non-admin user
    await expect(app.channels.registerChannel(20, '@tech_daily')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    // Rejects when bot lacks can_post_messages
    ch1.members.set(999, { status: 'administrator', can_post_messages: false });
    await expect(app.channels.registerChannel(10, '@tech_daily')).rejects.toMatchObject({
      code: 'VALIDATION',
    });

    // Restore bot posting right -> registration succeeds & auto-promotes user to channel_admin
    ch1.members.set(999, {
      status: 'administrator',
      can_post_messages: true,
      can_edit_messages: true,
      can_delete_messages: false,
    });
    const reg = await app.channels.registerChannel(10, '@tech_daily');
    expect(reg.channel.telegramChatId).toBe(-1001001);
    expect(reg.channel.linkedChatId).toBe(-1009001);
    expect(reg.channel.botCanPost).toBe(true);
    expect(reg.channel.botCanEdit).toBe(true);
    expect((await app.users.getById(10))?.role).toBe('channel_admin');

    // Free plan allows 1 channel -> registering a 2nd fails with LIMIT_EXCEEDED
    await expect(app.channels.registerChannel(10, '@second_ch')).rejects.toMatchObject({
      code: 'LIMIT_EXCEEDED',
    });

    // Upgrading to Pro allows registering 2nd channel and enabling Discussion Q&A
    const proPlan = (await app.plans.listPublicPlans()).find((p) => p.slug === 'pro')!;
    await app.plans.activatePlanForUser(10, proPlan.id);
    const reg2 = await app.channels.registerChannel(10, '@second_ch');
    expect(reg2.channel.telegramChatId).toBe(-1001002);

    // Timezone & quiet hours validation
    expect(isValidTimezone('Asia/Tehran')).toBe(true);
    expect(isValidTimezone('Mars/Olympus')).toBe(false);
    await expect(
      app.channels.updatePublishingSettings(10, reg.channel.id, { timezone: 'Invalid/Zone' }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    const pub = await app.channels.updatePublishingSettings(10, reg.channel.id, {
      timezone: 'Asia/Tehran',
      publishMode: 'auto',
      quietHoursStart: 23,
      quietHoursEnd: 7,
    });
    expect(pub.timezone).toBe('Asia/Tehran');
    expect(pub.publishMode).toBe('auto');

    // Content config: invalid HTML signature rejected; valid Q&A enabled on Pro channel with linked group
    await expect(
      app.channels.updateContentConfig(10, reg.channel.id, { signature: '<script>x</script>' }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    const cnt = await app.channels.updateContentConfig(10, reg.channel.id, {
      topics: ['AI', 'Dev'],
      signature: '<b>@tech_daily</b>',
      qaEnabled: true,
    });
    expect(cnt.contentConfig.qaEnabled).toBe(true);
    expect(cnt.contentConfig.topics).toEqual(['AI', 'Dev']);

    // Real-time my_chat_member detects rights loss & blocks resume until restored
    const lost = await app.channels.handleMyChatMember({
      chat: { id: -1001001, type: 'channel', title: 'Tech Daily' },
      from: { id: 10, is_bot: false, first_name: 'Owner' },
      date: clock.now(),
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
      new_chat_member: {
        status: 'kicked',
        user: { id: 999, is_bot: true, first_name: 'OG' },
        until_date: 0,
      },
    });
    expect(lost.event).toBe('lost');
    expect(lost.channel?.status).toBe('permissions_error');
    await expect(app.channels.setChannelStatus(10, reg.channel.id, 'active')).rejects.toMatchObject(
      {
        code: 'CONFLICT',
      },
    );

    const restored = await app.channels.handleMyChatMember({
      chat: { id: -1001001, type: 'channel', title: 'Tech Daily' },
      from: { id: 10, is_bot: false, first_name: 'Owner' },
      date: clock.now(),
      old_chat_member: {
        status: 'kicked',
        user: { id: 999, is_bot: true, first_name: 'OG' },
        until_date: 0,
      },
      new_chat_member: {
        status: 'administrator',
        user: { id: 999, is_bot: true, first_name: 'OG' },
        can_be_edited: false,
        is_anonymous: false,
        can_manage_chat: true,
        can_delete_messages: true,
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
    });
    expect(restored.event).toBe('restored');
    expect(restored.channel?.status).toBe('active');

    await db.close();
  });

  it('secures one-time hashed transfer & creator recovery tokens against outsiders, expiry, and concurrent races', async () => {
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());

    const ch: MockChannelState = {
      id: -1005001,
      type: 'channel',
      title: 'Ownership Test',
      username: 'own_test',
      members: new Map([
        [999, { status: 'administrator', can_post_messages: true }],
        [10, { status: 'administrator', can_post_messages: true }], // registered channel
        [20, { status: 'administrator', can_post_messages: true }], // valid transferee
        [30, { status: 'creator' }], // true Telegram creator
        [40, { status: 'left' }], // outsider
      ]),
    };

    const app = createApp({
      db,
      api: makeTelegramMock(
        new Map<string | number, MockChannelState>([
          ['@own_test', ch],
          [-1005001, ch],
        ]),
      ),
      fetch: noopFetch,
      clock,
      logger: createConsoleLogger('error'),
      superAdminIds: [1],
    });

    await app.users.upsertFromTelegram({ id: 1, firstName: 'Admin', isBootstrapSuperAdmin: true });
    await app.users.upsertFromTelegram({ id: 10, firstName: 'AdminA' });
    await app.users.upsertFromTelegram({ id: 20, firstName: 'AdminB' });
    await app.users.upsertFromTelegram({ id: 30, firstName: 'RealCreator' });
    await app.users.upsertFromTelegram({ id: 40, firstName: 'Attacker' });

    const { channel } = await app.channels.registerChannel(10, '@own_test');

    // Issue one-time transfer token; verify plaintext is NOT stored in DB
    const issued = await app.channels.issueTransferToken(10, channel.id);
    expect(issued.rawToken.startsWith('ogt_')).toBe(true);
    const storedRows = await db.all<{ token_hash: string }>(
      'SELECT token_hash FROM channel_tokens',
    );
    expect(storedRows).toHaveLength(1);
    expect(storedRows[0]!.token_hash).not.toBe(issued.rawToken);
    expect(storedRows[0]!.token_hash).toHaveLength(64); // SHA-256 hex

    // Outsider cannot redeem even if they steal the token (and failed check doesn't burn it)
    await expect(app.channels.redeemOwnershipToken(40, issued.rawToken)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    // 5-way concurrent redemption by AdminB -> strictly 1 succeeds, 4 fail
    const races = await Promise.allSettled(
      Array.from({ length: 5 }, () => app.channels.redeemOwnershipToken(20, issued.rawToken)),
    );
    expect(races.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(races.filter((r) => r.status === 'rejected')).toHaveLength(4);
    expect((await app.channels.getChannelForActor(20, channel.id)).ownerUserId).toBe(20);

    // Non-creator (AdminA) CANNOT initiate self-service creator recovery
    await expect(app.channels.initiateCreatorRecovery(10, '@own_test')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    // True Telegram Creator (30) initiates self-service recovery -> locked to user 30
    const rec = await app.channels.initiateCreatorRecovery(30, '@own_test');
    expect(rec.rawToken.startsWith('ogr_')).toBe(true);
    // AdminA cannot steal and redeem creator's locked recovery token
    await expect(app.channels.redeemOwnershipToken(10, rec.rawToken)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    // Creator redeems and regains ownership
    const recovered = await app.channels.redeemOwnershipToken(30, rec.rawToken);
    expect(recovered.channel.ownerUserId).toBe(30);
    expect(recovered.previousOwnerId).toBe(20);

    // Expired token is rejected
    const expiring = await app.channels.issueTransferToken(30, channel.id);
    clock.advance(20 * 60);
    await expect(app.channels.redeemOwnershipToken(20, expiring.rawToken)).rejects.toMatchObject({
      code: 'CONFLICT',
    });

    await db.close();
  });
});
