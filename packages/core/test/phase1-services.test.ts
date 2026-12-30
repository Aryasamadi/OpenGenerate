import {
  type BotApi,
  type BotMethod,
  type BotParams,
  type BotResult,
  createApp,
  createConsoleLogger,
  createTranslator,
  DomainError,
  MAX_ACTIVE_TICKETS_PER_USER,
  migrate,
  TelegramApiError,
  validateTelegramHtml,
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

function makeBotApi(
  handlers: Partial<Record<string, (p?: Record<string, unknown>) => unknown>> = {},
) {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
  const api: BotApi = {
    async call<M extends BotMethod>(method: M, params?: BotParams<M>): Promise<BotResult<M>> {
      const m = String(method);
      const p = params as Record<string, unknown> | undefined;
      calls.push({ method: m, params: p });
      const fn = handlers[m];
      if (fn) return (await fn(p)) as BotResult<M>;
      return true as unknown as BotResult<M>;
    },
  };
  return { api, calls };
}

describe('validateTelegramHtml', () => {
  it('accepts valid Telegram HTML subset and rejects malformed or unsafe tags', () => {
    expect(
      validateTelegramHtml('Hello <b>World</b> &amp; <a href="https://example.com">link</a>'),
    ).toEqual({
      valid: true,
    });
    expect(
      validateTelegramHtml('<pre><code class="language-ts">const x = 1;</code></pre>'),
    ).toEqual({
      valid: true,
    });
    expect(validateTelegramHtml('<blockquote expandable>Quote</blockquote>')).toEqual({
      valid: true,
    });

    expect(validateTelegramHtml('').valid).toBe(false);
    expect(validateTelegramHtml('<script>alert(1)</script>').valid).toBe(false);
    expect(validateTelegramHtml('<a href="javascript:alert(1)">bad</a>').valid).toBe(false);
    expect(validateTelegramHtml('<b>unclosed').valid).toBe(false);
    expect(validateTelegramHtml('<b><i>wrong</b></i>').valid).toBe(false);
    expect(validateTelegramHtml('stray > char').valid).toBe(false);
    expect(validateTelegramHtml('stray < char').valid).toBe(false);
    expect(validateTelegramHtml('<b style="color:red">no attrs</b>').valid).toBe(false);
  });
});

describe('UserManagementService & RBAC invariants', () => {
  it('enforces RBAC, self-protection, bootstrap-admin protection, last-admin protection, search & audit', async () => {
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

    await app.users.upsertFromTelegram({
      id: 1,
      firstName: 'Root',
      username: 'root_admin',
      isBootstrapSuperAdmin: true,
    });
    await app.users.upsertFromTelegram({ id: 2, firstName: 'Alice', username: 'alice_dev' });
    await app.users.upsertFromTelegram({ id: 3, firstName: 'Bob%Test', username: 'bob_ops' });

    // Non-admin cannot list, search, ban, or change roles
    await expect(app.userMgmt.listUsers(2)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(app.userMgmt.banUser(2, 3, 'nope')).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // Self-ban and self-demotion are blocked
    await expect(app.userMgmt.banUser(1, 1, 'oops')).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(app.userMgmt.setUserRole(1, 1, 'user')).rejects.toMatchObject({
      code: 'CONFLICT',
    });

    // Promote user 2 to super_admin, then verify bootstrap admin 1 still cannot be demoted by 2
    const promoted = await app.userMgmt.setUserRole(1, 2, 'super_admin');
    expect(promoted.role).toBe('super_admin');
    await expect(app.userMgmt.setUserRole(2, 1, 'user')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await expect(app.userMgmt.banUser(2, 1, 'coup')).rejects.toMatchObject({ code: 'CONFLICT' });

    // Demote user 2 to channel_admin and verify role stats & filter
    const chAdmin = await app.userMgmt.setUserRole(1, 2, 'channel_admin');
    expect(chAdmin.role).toBe('channel_admin');
    expect((await app.users.count()).channelAdmins).toBe(1);
    expect((await app.userMgmt.listUsers(1, 'channel_admin')).items.map((u) => u.id)).toEqual([2]);

    // Search by numeric ID, @username, and literal LIKE wildcard (%)
    expect((await app.userMgmt.searchUsers(1, '2')).map((u) => u.id)).toEqual([2]);
    expect((await app.userMgmt.searchUsers(1, '@ALICE_dev')).map((u) => u.id)).toEqual([2]);
    expect((await app.userMgmt.searchUsers(1, 'Bob%')).map((u) => u.id)).toEqual([3]);

    // Ban and unban user 3
    const banned = await app.userMgmt.banUser(1, 3, 'abuse');
    expect(banned.isBanned).toBe(true);
    expect(banned.banReason).toBe('abuse');
    expect((await app.userMgmt.listUsers(1, 'banned')).total).toBe(1);

    const unbanned = await app.userMgmt.unbanUser(1, 3);
    expect(unbanned.isBanned).toBe(false);
    expect(unbanned.banReason).toBeNull();

    // Audit log recorded every sensitive action
    const auditActions = (await app.audit.recent(20)).map((a) => a.action);
    expect(auditActions).toContain('user.role_changed');
    expect(auditActions).toContain('user.banned');
    expect(auditActions).toContain('user.unbanned');

    await db.close();
  });
});

describe('SupportService', () => {
  it('enforces ownership isolation, active ticket limits, status transitions, and admin replies', async () => {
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
    await app.users.upsertFromTelegram({ id: 10, firstName: 'UserA' });
    await app.users.upsertFromTelegram({ id: 20, firstName: 'UserB' });

    const ticket = await app.support.createTicket(
      10,
      'Billing question',
      'How do Stars plans work?',
    );
    expect(ticket.status).toBe('open');

    // UserB cannot view, reply to, or close UserA's ticket
    await expect(app.support.getUserTicket(20, ticket.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(app.support.replyAsUser(20, ticket.id, 'hijack')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(app.support.closeAsUser(20, ticket.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    // Admin replies -> status becomes 'answered'
    const replied = await app.support.replyAsAdmin(1, ticket.id, 'Stars plans arrive in Phase 2.');
    expect(replied.ticket.status).toBe('answered');

    // User replies -> status returns to 'open'
    await app.support.replyAsUser(10, ticket.id, 'Thanks! When is Phase 2?');
    const thread = await app.support.getUserTicket(10, ticket.id);
    expect(thread.ticket.status).toBe('open');
    expect(thread.messages).toHaveLength(3);

    // Active ticket anti-spam cap
    for (let i = 2; i <= MAX_ACTIVE_TICKETS_PER_USER; i++) {
      await app.support.createTicket(10, `Ticket ${i}`, 'Details here.');
    }
    await expect(app.support.createTicket(10, 'Too many', 'Spam details.')).rejects.toThrow(
      DomainError,
    );

    // Closing a ticket frees a slot and prevents user replies
    await app.support.closeAsUser(10, ticket.id);
    await expect(app.support.replyAsUser(10, ticket.id, 'after close')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    const next = await app.support.createTicket(10, 'Slot freed', 'Now it works.');
    expect(next.id).toBeGreaterThan(ticket.id);

    await db.close();
  });
});

describe('MandatoryChannelService', () => {
  it('enforces locale-scoped channels, caches positive checks, invalidates on update, and fails open on unreachable channels', async () => {
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());

    const membership = new Map<string, string>(); // `${chatId}:${userId}` -> status
    let brokenChannelId = '';
    const { api, calls } = makeBotApi({
      getChat: (p) => {
        if (p?.chat_id === '@fa_news') {
          return { id: -100111, title: 'Persian News', username: 'fa_news', type: 'channel' };
        }
        return { id: -100222, title: 'Global News', username: 'global_news', type: 'channel' };
      },
      getChatMember: (p) => {
        const cid = String(p?.chat_id ?? '');
        if (cid === brokenChannelId) {
          throw new TelegramApiError(
            'getChatMember',
            403,
            'Forbidden: bot was kicked from channel',
          );
        }
        const status = membership.get(`${cid}:${p?.user_id}`) ?? 'left';
        return { status };
      },
    });

    const app = createApp({
      db,
      api,
      fetch: noopFetch,
      clock,
      logger: createConsoleLogger('error'),
      superAdminIds: [1],
    });

    const admin = await app.users.upsertFromTelegram({
      id: 1,
      firstName: 'Admin',
      isBootstrapSuperAdmin: true,
    });
    const faUser = await app.users.upsertFromTelegram({ id: 50, firstName: 'Nima' });
    const enUser = await app.users.upsertFromTelegram({ id: 60, firstName: 'Emma' });

    // Add a Persian-only mandatory channel with Telegram verification
    const faCh = await app.mandatoryChannels.addChannel(1, {
      chatId: '@fa_news',
      localeScope: 'fa',
      verifyWithTelegram: true,
    });
    expect(faCh.chatId).toBe('-100111');
    expect(faCh.inviteUrl).toBe('https://t.me/fa_news');

    // Super admin always bypasses
    expect((await app.mandatoryChannels.checkMembership(admin, 'fa')).ok).toBe(true);
    // English user is NOT gated by Persian-only channel
    expect((await app.mandatoryChannels.checkMembership(enUser, 'en')).ok).toBe(true);
    // Persian user IS gated
    const gated = await app.mandatoryChannels.checkMembership(faUser, 'fa');
    expect(gated.ok).toBe(false);
    expect(gated.missing).toHaveLength(1);

    // User joins channel -> passes and is cached
    membership.set('-100111:50', 'member');
    const firstPass = await app.mandatoryChannels.checkMembership(faUser, 'fa');
    expect(firstPass.ok).toBe(true);
    const checksAfterPass = calls.filter((c) => c.method === 'getChatMember').length;

    // Second check within TTL hits KV cache (0 additional getChatMember calls)
    const cachedPass = await app.mandatoryChannels.checkMembership(faUser, 'fa');
    expect(cachedPass.ok).toBe(true);
    expect(calls.filter((c) => c.method === 'getChatMember').length).toBe(checksAfterPass);

    // Admin adds a global channel -> version bumps, immediately invalidating KV cache!
    const globalCh = await app.mandatoryChannels.addChannel(1, {
      chatId: '@global_news',
      localeScope: 'all',
      verifyWithTelegram: true,
    });
    const afterAdd = await app.mandatoryChannels.checkMembership(faUser, 'fa');
    expect(afterAdd.ok).toBe(false);
    expect(afterAdd.missing.map((c) => c.id)).toEqual([globalCh.id]);

    // If bot is kicked from globalCh, fail-open avoids bricking users
    brokenChannelId = globalCh.chatId;
    const failOpen = await app.mandatoryChannels.checkMembership(faUser, 'fa', {
      bypassCache: true,
    });
    expect(failOpen.ok).toBe(true);

    await db.close();
  });
});

describe('UiTextService & PlatformSettingsService', () => {
  it('validates HTML, persists dynamic overrides, resets defaults, and toggles global automation', async () => {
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
    await app.users.upsertFromTelegram({ id: 2, firstName: 'User' });

    // Rejects invalid Telegram HTML
    await expect(app.uiTexts.setOverride(1, 'fa', 'home_title', '<b>broken')).rejects.toMatchObject(
      { code: 'VALIDATION' },
    );

    // Sets valid override
    const updated = await app.uiTexts.setOverride(1, 'fa', 'home_title', '🚀 <b>اپن‌جنریت</b>');
    expect(updated.overrideValue).toBe('🚀 <b>اپن‌جنریت</b>');

    const map = await app.uiTexts.getOverridesMap('fa');
    const tr = createTranslator('fa', map);
    expect(tr('home_title')).toBe('🚀 <b>اپن‌جنریت</b>');

    // Filtered listing shows only customized keys
    const customList = await app.uiTexts.listKeys(1, 'fa', 'custom');
    expect(customList.total).toBe(1);
    expect(customList.items[0]?.key).toBe('home_title');

    // Reset restores default
    const reset = await app.uiTexts.resetOverride(1, 'fa', 'home_title');
    expect(reset.overrideValue).toBeNull();

    // Global automation toggle
    expect(await app.platformSettings.isGlobalAutomationEnabled()).toBe(true);
    await expect(app.platformSettings.setGlobalAutomation(2, false)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await app.platformSettings.setGlobalAutomation(1, false);
    expect(await app.platformSettings.isGlobalAutomationEnabled()).toBe(false);

    await db.close();
  });
});
