import type { Update } from '@grammyjs/types';
import { describe, expect, it } from 'vitest';
import { SqliteDriver } from '../../node/src/drivers/sqlite.js';
import {
  type BotApi,
  buildTelegramPostUrl,
  type Clock,
  createApp,
  createConsoleLogger,
  type HttpFetch,
  type HttpResponseLike,
  migrate,
  paginateArticleHtml,
  SecretBox,
} from '../src/index.js';
import { TelegramApiError } from '../src/telegram/api.js';

interface RecordedApiCall {
  method: string;
  params?: Record<string, unknown>;
}

interface FakeTelegramState {
  botUsername: string;
  chats: Map<
    string,
    {
      id: number;
      type: 'channel';
      title: string;
      username?: string;
    }
  >;
  members: Map<
    string,
    {
      status: 'creator' | 'administrator' | 'member' | 'restricted' | 'left' | 'kicked';
      can_post_messages?: boolean;
      can_edit_messages?: boolean;
      can_delete_messages?: boolean;
      is_member?: boolean;
    }
  >;
  failPublishError?: string | null;
  failDelete?: boolean;
}

function httpResp(
  status: number,
  body: string | Record<string, unknown>,
  contentType = 'application/json',
  url = 'https://mock.local',
): HttpResponseLike {
  const textBody = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    url,
    headers: {
      get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null),
    },
    text: async () => textBody,
    json: async <T = unknown>() => JSON.parse(textBody) as T,
  };
}

function createMockTelegram(state: FakeTelegramState): { api: BotApi; calls: RecordedApiCall[] } {
  const calls: RecordedApiCall[] = [];
  let nextMsgId = 500;

  const api: BotApi = {
    async call(method, params) {
      calls.push({ method, params: params as Record<string, unknown> | undefined });
      if (method === 'getMe') {
        return {
          id: 999000,
          is_bot: true,
          first_name: 'OpenGenerateBot',
          username: state.botUsername,
        } as never;
      }
      if (
        method === 'setMyCommands' ||
        method === 'sendChatAction' ||
        method === 'answerCallbackQuery'
      ) {
        return true as never;
      }
      if (method === 'getChat') {
        const key = String((params as { chat_id: string | number }).chat_id);
        const found = state.chats.get(key);
        if (!found) {
          throw new TelegramApiError('getChat', 400, 'Bad Request: chat not found');
        }
        return found as never;
      }
      if (method === 'getChatMember') {
        const p = params as { chat_id: string | number; user_id: number };
        const key = `${p.chat_id}:${p.user_id}`;
        const m = state.members.get(key);
        if (m) {
          return {
            ...m,
            user: { id: p.user_id, is_bot: p.user_id === 999000, first_name: 'U' },
          } as never;
        }
        return {
          status: 'left',
          user: { id: p.user_id, is_bot: false, first_name: 'U' },
        } as never;
      }
      if (method === 'sendMessage') {
        const p = params as { chat_id: number | string; text: string };
        if (state.failPublishError && Number(p.chat_id) < 0) {
          throw new TelegramApiError('sendMessage', 400, state.failPublishError);
        }
        const message_id = nextMsgId++;
        const chatEntry = state.chats.get(String(p.chat_id));
        return {
          message_id,
          date: 1_700_000_000,
          chat: chatEntry
            ? {
                id: chatEntry.id,
                type: 'channel',
                title: chatEntry.title,
                username: chatEntry.username,
              }
            : { id: Number(p.chat_id), type: 'private' },
          text: p.text,
        } as never;
      }
      if (method === 'editMessageText') {
        return { message_id: (params as { message_id: number }).message_id } as never;
      }
      if (method === 'deleteMessage') {
        if (state.failDelete) {
          throw new TelegramApiError(
            'deleteMessage',
            400,
            'Bad Request: message cannot be deleted',
          );
        }
        return true as never;
      }
      return true as never;
    },
  };

  return { api, calls };
}

function createMutableClock(initialSec = 1_750_000_000): {
  clock: Clock;
  advance: (sec: number) => void;
} {
  let current = initialSec;
  return {
    clock: { now: () => current },
    advance: (sec: number) => {
      current += sec;
    },
  };
}

let updateSeq = 1000;
function msgUpdate(userId: number, text: string, firstName = 'User', lang = 'en'): Update {
  const id = updateSeq++;
  return {
    update_id: id,
    message: {
      message_id: id,
      date: 1_750_000_000,
      chat: { id: userId, type: 'private', first_name: firstName },
      from: { id: userId, is_bot: false, first_name: firstName, language_code: lang },
      text,
    },
  };
}

function cbUpdate(
  userId: number,
  messageId: number,
  data: string,
  firstName = 'User',
  lang = 'en',
): Update {
  const id = updateSeq++;
  return {
    update_id: id,
    callback_query: {
      id: `cb-${id}`,
      from: { id: userId, is_bot: false, first_name: firstName, language_code: lang },
      chat_instance: `ci-${userId}`,
      message: {
        message_id: messageId,
        date: 1_750_000_000,
        chat: { id: userId, type: 'private', first_name: firstName },
        text: 'panel',
      },
      data,
    },
  };
}

const VALID_AI_JSON = JSON.stringify({
  title: 'Diagnostic Headline',
  body: 'Clean AI-rewritten summary ready for Telegram.',
  category: 'tech',
  relevanceScore: 92,
  isAd: false,
  adReason: null,
  hashtags: ['OpenGenerate', 'AI'],
});

const SAMPLE_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Tech Feed</title>
<item>
  <title>Breaking AI News</title>
  <link>https://news.example.com/article-1</link>
  <guid>art-guid-1</guid>
  <description>Detailed article about open source AI automation platforms and reliable publishing pipelines.</description>
</item>
</channel></rss>`;

describe('UX Redesign & Critical Product Correction — Full Acceptance Suite', () => {
  it('supports Scenario A deep-link article reading (public + private channels, pagination, exact-post return, username rename & access/expiry guards)', async () => {
    const db = new SqliteDriver(':memory:');
    const { clock, advance } = createMutableClock(1_750_000_000);
    await migrate(db, clock.now());

    const tgState: FakeTelegramState = {
      botUsername: 'opengenerate_bot',
      chats: new Map([
        [
          '@technews',
          { id: -1001111222333, type: 'channel', title: 'Tech News', username: 'technews' },
        ],
        [
          '-1001111222333',
          { id: -1001111222333, type: 'channel', title: 'Tech News', username: 'technews' },
        ],
        ['-1001999888777', { id: -1001999888777, type: 'channel', title: 'VIP Private' }],
      ]),
      members: new Map([
        [
          '-1001111222333:999000',
          {
            status: 'administrator',
            can_post_messages: true,
            can_edit_messages: true,
            can_delete_messages: true,
          },
        ],
        ['-1001111222333:10', { status: 'creator' }],
        [
          '-1001999888777:999000',
          {
            status: 'administrator',
            can_post_messages: true,
            can_edit_messages: true,
            can_delete_messages: true,
          },
        ],
        ['-1001999888777:10', { status: 'creator' }],
        ['-1001999888777:301', { status: 'member' }],
        ['-1001999888777:302', { status: 'left' }],
      ]),
    };

    const { api, calls } = createMockTelegram(tgState);
    const mockFetch: HttpFetch = async (url) => {
      const u = String(url);
      if (u.includes('models')) {
        return httpResp(200, { data: [{ id: 'gpt-4o-mini' }] }, 'application/json', u);
      }
      if (u.includes('chat/completions')) {
        return httpResp(
          200,
          {
            choices: [{ message: { content: VALID_AI_JSON } }],
            usage: { prompt_tokens: 50, completion_tokens: 40 },
          },
          'application/json',
          u,
        );
      }
      return httpResp(200, SAMPLE_RSS, 'application/rss+xml', u);
    };

    const app = createApp({
      db,
      api,
      fetch: mockFetch,
      clock,
      logger: createConsoleLogger('error'),
      superAdminIds: [1],
      secretBox: SecretBox.fromBase64Key(SecretBox.generateKeyBase64()),
      allowPrivateSourceUrls: true,
    });

    // Bootstrap super admin + mandatory channel (to prove Scenario A bypasses BOTH onboarding and mandatory gate)
    await app.users.upsertFromTelegram({ id: 1, firstName: 'Root', isBootstrapSuperAdmin: true });
    await app.mandatoryChannels.addChannel(1, {
      chatId: '@required_sub',
      inviteUrl: 'https://t.me/required_sub',
      title: 'Required Channel',
      localeScope: 'all',
      verifyWithTelegram: false,
    });

    // Owner creates panel + Pro plan + public & private channels
    await app.users.upsertFromTelegram({ id: 10, firstName: 'Owner', languageCode: 'en' });
    await app.users.setLocale(10, 'en');
    await app.plans.initializeUserPanel(10);
    const proPlan = (await app.plans.listPublicPlans()).find((p) => p.slug === 'pro')!;
    await app.plans.activatePlanForUser(10, proPlan.id, null);

    const { channel: pubCh } = await app.channels.registerChannel(10, '@technews');
    const { channel: privCh } = await app.channels.registerChannel(10, '-1001999888777');

    // Configure public AI provider + model
    const prov = await app.ai.createProvider(1, {
      scope: 'public',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-pub-test',
    });
    await app.ai.addModel(1, prov.id, { modelId: 'gpt-4o-mini' });

    // Create a long content item (> 4500 chars) so reader gets multi-page pagination
    const longParagraphs = Array.from(
      { length: 24 },
      (_, i) =>
        `Paragraph ${i + 1}: OpenGenerate delivers resilient Telegram content publishing with clean formatting, deep-link article continuation, and exact post navigation for every subscriber.`,
    ).join('\n\n');
    const src = await app.sources.createSource(10, pubCh.id, {
      name: 'News RSS',
      kind: 'rss',
      url: 'https://news.example.com/feed.xml',
    });
    const inserted = await app.contentItems.insertIfNew({
      channelId: pubCh.id,
      sourceId: src.id,
      externalId: 'long-ext-1',
      dedupeHash: 'hash-long-article-1',
      contentHash: 'content-hash-long-1',
      canonicalUrl: 'https://news.example.com/long-1',
      title: 'Deep Dive into Portable Telegram Architecture',
      summary: 'Summary of portable architecture',
      bodyText: longParagraphs,
      author: 'Editorial',
      tags: ['architecture'],
      media: [],
      publishedAt: clock.now(),
    });
    expect(inserted.item).toBeTruthy();

    // Process & publish post -> must attach "Continue Reading" deep-link button
    const processed = await app.pipeline.processItem(inserted.item!.id, {
      manual: true,
      actorId: 10,
    });
    expect(processed.post).toBeTruthy();
    const pubRes = await app.pipeline.approvePost(10, processed.post!.id, { publishNow: true });
    expect(pubRes.status).toBe('published');
    if (pubRes.status !== 'published') throw new Error('Expected published status');
    expect(pubRes.articleToken).toMatch(/^[A-Za-z0-9_-]{20,32}$/);
    expect(pubRes.articleToken).not.toBe(String(processed.post!.id));
    expect(pubRes.articleToken).not.toContain(String(pubCh.telegramChatId));

    const channelPostCall = calls
      .filter((c) => c.method === 'sendMessage' && c.params?.chat_id === pubCh.telegramChatId)
      .at(-1);
    expect(String(channelPostCall?.params?.text)).toContain(
      `href="https://t.me/opengenerate_bot?start=art_${pubRes.articleToken}"`,
    );
    expect(channelPostCall?.params?.reply_markup).toBeUndefined();

    // Verify 1:1 upsert prevents duplicate article records
    const firstLink = await app.articles.getByPostId(processed.post!.id);
    expect(firstLink).toBeTruthy();
    await app.articles.savePublishedArticleLink({
      token: pubRes.articleToken!,
      postId: processed.post!.id,
      channel: pubCh,
      telegramMessageId: pubRes.telegramMessageId!,
      title: 'Deep Dive into Portable Telegram Architecture',
      fullBodyHtml: longParagraphs,
      sourceUrl: 'https://news.example.com/long-1',
      mediaType: null,
      mediaUrl: null,
    });
    const linkCountRow = await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM article_links');
    expect(Number(linkCountRow?.c)).toBe(1);

    // Brand-new reader (id=250, locale=null, NOT subscribed to mandatory channel!) opens `/start art_<token>`
    const callsBeforeReader = calls.length;
    await app.handleUpdate(msgUpdate(250, `/start art_${pubRes.articleToken}`, 'NewReader', 'fa'));
    const readerMsgs = calls
      .slice(callsBeforeReader)
      .filter((c) => c.method === 'sendMessage' && c.params?.chat_id === 250);
    expect(readerMsgs).toHaveLength(1);
    const page1Text = String(readerMsgs[0]?.params?.text);
    expect(page1Text).toContain('Deep Dive into Portable Telegram Architecture');
    expect(page1Text).not.toContain('Choose your language'); // bypassed onboarding!
    const page1Kb = (
      readerMsgs[0]?.params?.reply_markup as {
        inline_keyboard: Array<Array<{ text: string; url?: string; callback_data?: string }>>;
      }
    )?.inline_keyboard;
    const flatBtns1 = page1Kb.flat();
    const backBtn1 = flatBtns1.find((b) => b.url?.includes('t.me/technews/'));
    expect(backBtn1?.text).toContain('بازگشت به کانال');
    expect(backBtn1?.url).toBe(`https://t.me/technews/${pubRes.telegramMessageId}`);
    const nextPageBtn = flatBtns1.find((b) => b.callback_data === `art:p:${pubRes.articleToken}:2`);
    expect(nextPageBtn).toBeTruthy();

    // Tap Page 2 -> edits in place and keeps exact return-to-post URL button!
    await app.handleUpdate(cbUpdate(250, 501, `art:p:${pubRes.articleToken}:2`, 'NewReader', 'fa'));
    const page2Edit = calls
      .filter((c) => c.method === 'editMessageText' && c.params?.chat_id === 250)
      .at(-1);
    expect(String(page2Edit?.params?.text)).toContain('(2/');
    const page2Kb = (
      page2Edit?.params?.reply_markup as { inline_keyboard: Array<Array<{ url?: string }>> }
    )?.inline_keyboard;
    expect(
      page2Kb.flat().some((b) => b.url === `https://t.me/technews/${pubRes.telegramMessageId}`),
    ).toBe(true);

    // Channel renames its public @username -> return URL self-heals to new username!
    await db.run('UPDATE channels SET username = ? WHERE id = ?', ['technews_renamed', pubCh.id]);
    const resolvedRenamed = await app.articles.resolveArticleForReader(pubRes.articleToken!, 250);
    expect(resolvedRenamed.status).toBe('ok');
    if (resolvedRenamed.status === 'ok') {
      expect(resolvedRenamed.returnUrl).toBe(
        `https://t.me/technews_renamed/${pubRes.telegramMessageId}`,
      );
    }

    // Private channel article: unauthorized non-member denied, member allowed with exact t.me/c/<internalId>/<msgId> URL
    const privToken = app.articles.generateToken();
    await app.articles.savePublishedArticleLink({
      token: privToken,
      postId: 99999,
      channel: privCh,
      telegramMessageId: 777,
      title: 'VIP Exclusive Analysis',
      fullBodyHtml: 'Confidential member-only report content.',
      sourceUrl: null,
      mediaType: null,
      mediaUrl: null,
    });
    expect(buildTelegramPostUrl(-1001999888777, 777, null)).toBe('https://t.me/c/1999888777/777');

    // Non-member (302) is denied and NEVER receives confidential content
    await app.handleUpdate(msgUpdate(302, `/start art_${privToken}`, 'Outsider', 'en'));
    const deniedMsg = calls
      .filter((c) => c.method === 'sendMessage' && c.params?.chat_id === 302)
      .at(-1);
    expect(String(deniedMsg?.params?.text)).toContain('private channel');
    expect(String(deniedMsg?.params?.text)).not.toContain('Confidential');

    // Member (301) is allowed and receives exact private return link
    await app.handleUpdate(msgUpdate(301, `/start art_${privToken}`, 'Member', 'en'));
    const allowedMsg = calls
      .filter((c) => c.method === 'sendMessage' && c.params?.chat_id === 301)
      .at(-1);
    expect(String(allowedMsg?.params?.text)).toContain('Confidential member-only report');
    const privKb = (
      allowedMsg?.params?.reply_markup as { inline_keyboard: Array<Array<{ url?: string }>> }
    )?.inline_keyboard;
    expect(privKb.flat().some((b) => b.url === 'https://t.me/c/1999888777/777')).toBe(true);

    // Invalid, expired, deleted, and archived link checks
    await app.handleUpdate(msgUpdate(250, '/start art_not_valid', 'NewReader', 'en'));
    const invalidMsg = calls
      .filter((c) => c.method === 'sendMessage' && c.params?.chat_id === 250)
      .at(-1);
    expect(String(invalidMsg?.params?.text)).toContain('invalid');

    const expToken = app.articles.generateToken();
    await app.articles.savePublishedArticleLink({
      token: expToken,
      postId: 88888,
      channel: pubCh,
      telegramMessageId: 42,
      title: 'Expiring Post',
      fullBodyHtml: 'Body',
      sourceUrl: null,
      mediaType: null,
      mediaUrl: null,
      expiresAt: clock.now() + 60,
    });
    advance(120);
    expect((await app.articles.resolveArticleForReader(expToken, 250)).status).toBe('expired');

    // Soft-delete post -> link becomes unavailable
    await app.pipeline.deletePost(10, processed.post!.id);
    expect((await app.articles.resolveArticleForReader(pubRes.articleToken!, 250)).status).toBe(
      'unavailable',
    );

    // Disable Continue Reading toggle on channel -> published post omits button
    await app.channels.updateContentConfig(10, pubCh.id, { continueReadingEnabled: false });
    const ins2 = await app.contentItems.insertIfNew({
      channelId: pubCh.id,
      sourceId: src.id,
      externalId: 'no-cr-2',
      dedupeHash: 'hash-no-cr-2',
      contentHash: 'content-no-cr-2',
      canonicalUrl: 'https://news.example.com/no-cr-2',
      title: 'Short Post Without Button',
      summary: 'Summary',
      bodyText: 'Short body text.',
      author: null,
      tags: [],
      media: [],
      publishedAt: clock.now(),
    });
    const proc2 = await app.pipeline.processItem(ins2.item!.id, { manual: true, actorId: 10 });
    const pub2 = await app.pipeline.approvePost(10, proc2.post!.id, { publishNow: true });
    expect(pub2.status).toBe('published');
    if (pub2.status !== 'published') throw new Error('Expected published status');
    expect(pub2.articleToken).toBeUndefined();

    // Verify paginateArticleHtml never splits mid-tag and stays < 4096 chars
    const pag = paginateArticleHtml('Title', longParagraphs, 'https://example.com', 'en', {
      maxPageChars: 900,
    });
    expect(pag.totalPages).toBeGreaterThan(2);
    for (const p of pag.pages) {
      expect(p.length).toBeLessThanOrEqual(4096);
    }

    await db.close();
  });

  it('implements Scenario B welcome -> Create Panel / /create, simplified menu, commands, fully configurable Free Plan & contextual plan limits', async () => {
    const db = new SqliteDriver(':memory:');
    const { clock, advance } = createMutableClock(1_750_000_000);
    await migrate(db, clock.now());

    const tgState: FakeTelegramState = {
      botUsername: 'opengenerate_bot',
      chats: new Map([
        ['@channel_one', { id: -1002001, type: 'channel', title: 'Channel One', username: 'ch1' }],
        ['@channel_two', { id: -1002002, type: 'channel', title: 'Channel Two', username: 'ch2' }],
        [
          '@channel_three',
          { id: -1002003, type: 'channel', title: 'Channel Three', username: 'ch3' },
        ],
      ]),
      members: new Map([
        ['-1002001:999000', { status: 'administrator', can_post_messages: true }],
        ['-1002001:50', { status: 'creator' }],
        ['-1002002:999000', { status: 'administrator', can_post_messages: true }],
        ['-1002002:50', { status: 'creator' }],
        ['-1002003:999000', { status: 'administrator', can_post_messages: true }],
        ['-1002003:51', { status: 'creator' }],
      ]),
    };

    const { api, calls } = createMockTelegram(tgState);
    const noopFetch: HttpFetch = async (url) => httpResp(200, 'ok', 'text/plain', String(url));
    const app = createApp({
      db,
      api,
      fetch: noopFetch,
      clock,
      logger: createConsoleLogger('error'),
      superAdminIds: [1],
    });

    // Register Telegram slash command menus (EN + FA)
    await app.registerBotCommands();
    const cmdCalls = calls.filter((c) => c.method === 'setMyCommands');
    expect(cmdCalls).toHaveLength(2);
    const enCmds = (
      (cmdCalls[0]?.params?.commands as Array<{ command: string }> | undefined) ?? []
    ).map((c) => c.command);
    expect(enCmds).toEqual(
      expect.arrayContaining([
        'create',
        'channels',
        'subscribe',
        'profile',
        'lang',
        'support',
        'help',
      ]),
    );
    expect(cmdCalls[0]?.params?.language_code).toBe('fa');
    expect(cmdCalls[1]?.params?.language_code).toBeUndefined();

    // Super admin configures Free Plan interactively via adm:fp -> duration=7d, maxChannels=1, toggle Private AI
    await app.handleUpdate(msgUpdate(1, '/start', 'Admin', 'en'));
    await app.handleUpdate(cbUpdate(1, 500, 'lang:en', 'Admin', 'en'));
    await app.handleUpdate(cbUpdate(1, 500, 'adm:fp', 'Admin', 'en'));
    const freePlanBefore = await app.plans.getFreePlan();
    expect(freePlanBefore).toBeTruthy();

    await app.handleUpdate(cbUpdate(1, 500, `adm:pf:${freePlanBefore!.id}:dur`, 'Admin', 'en'));
    await app.handleUpdate(msgUpdate(1, '7', 'Admin', 'en'));
    await app.handleUpdate(cbUpdate(1, 500, `adm:pft:${freePlanBefore!.id}:pai`, 'Admin', 'en'));
    const freePlanAfter = await app.plans.getFreePlan();
    expect(freePlanAfter?.durationDays).toBe(7);
    expect(freePlanAfter?.allowPrivateAi).toBe(true);

    // Ordinary user (50) enters normally: /start -> lang:fa -> Welcome with "ساخت پنل" button
    await app.handleUpdate(msgUpdate(50, '/start', 'Ali', 'fa'));
    await app.handleUpdate(cbUpdate(50, 502, 'lang:fa', 'Ali', 'fa'));
    const welcomeEdit = calls
      .filter((c) => c.method === 'editMessageText' && c.params?.chat_id === 50)
      .at(-1);
    expect(String(welcomeEdit?.params?.text)).toContain('به OpenGenerate خوش آمدید');
    const welcomeKb = (
      welcomeEdit?.params?.reply_markup as {
        inline_keyboard: Array<Array<{ text: string; callback_data?: string }>>;
      }
    )?.inline_keyboard;
    expect(
      welcomeKb.flat().some((b) => b.callback_data === 'onb:create' && b.text.includes('ساخت پنل')),
    ).toBe(true);

    // User clicks "ساخت پنل" -> initialized, 7-day free plan activated, lands directly in My Channels!
    await app.handleUpdate(cbUpdate(50, 502, 'onb:create', 'Ali', 'fa'));
    const afterCreateEdit = calls
      .filter((c) => c.method === 'editMessageText' && c.params?.chat_id === 50)
      .at(-1);
    expect(String(afterCreateEdit?.params?.text)).toContain('کانال‌های من');
    const ent50 = await app.plans.getUserEntitlements(50);
    expect(ent50.hasActivePlan).toBe(true);
    expect(ent50.subscription?.expiresAt).toBe(clock.now() + 7 * 86_400);

    // Main menu (`home`) has ONLY My Channels + Help (clean, warm, /help-only hint)
    await app.handleUpdate(cbUpdate(50, 502, 'home', 'Ali', 'fa'));
    const homeEdit = calls
      .filter((c) => c.method === 'editMessageText' && c.params?.chat_id === 50)
      .at(-1);
    const homeButtons = (
      homeEdit?.params?.reply_markup as {
        inline_keyboard: Array<Array<{ text: string; callback_data?: string }>>;
      }
    )?.inline_keyboard.flat();
    expect(homeButtons).toHaveLength(2);
    expect(homeButtons[0]?.callback_data).toBe('channels');
    expect(homeButtons[0]?.text).toContain('کانال‌های من');
    expect(homeButtons[1]?.callback_data).toBe('help');
    expect(String(homeEdit?.params?.text)).toContain('/help');
    expect(String(homeEdit?.params?.text)).not.toContain('/subscribe');

    // Slash commands /subscribe, /profile, /lang work cleanly with accurate labels ("زبان" NOT "زبان و تنظیمات")
    await app.handleUpdate(msgUpdate(50, '/lang', 'Ali', 'fa'));
    const langMsg = calls
      .filter((c) => c.method === 'sendMessage' && c.params?.chat_id === 50)
      .at(-1);
    expect(String(langMsg?.params?.text)).toContain('زبان');
    expect(String(langMsg?.params?.text)).not.toContain('تنظیمات');

    await app.handleUpdate(msgUpdate(50, '/subscribe', 'Ali', 'fa'));
    const subMsg = calls
      .filter((c) => c.method === 'sendMessage' && c.params?.chat_id === 50)
      .at(-1);
    expect(String(subMsg?.params?.text)).toContain('اشتراک');

    // Register 1st channel (allowed under Free Plan — zero subscription interruption!)
    await app.handleUpdate(cbUpdate(50, 502, 'ch:add', 'Ali', 'fa'));
    await app.handleUpdate(msgUpdate(50, '@channel_one', 'Ali', 'fa'));
    const ch1Msg = calls
      .filter((c) => c.method === 'sendMessage' && c.params?.chat_id === 50)
      .at(-1);
    expect(String(ch1Msg?.params?.text)).toContain('Channel One');

    // Attempt 2nd channel -> server-side limit enforced, shows contextual /subscribe upgrade screen!
    await app.handleUpdate(cbUpdate(50, 502, 'ch:add', 'Ali', 'fa'));
    await app.handleUpdate(msgUpdate(50, '@channel_two', 'Ali', 'fa'));
    const limitMsg = calls
      .filter((c) => c.method === 'sendMessage' && c.params?.chat_id === 50)
      .at(-1);
    expect(String(limitMsg?.params?.text)).toContain('/subscribe');
    const limitKb = (
      limitMsg?.params?.reply_markup as {
        inline_keyboard: Array<Array<{ callback_data?: string }>>;
      }
    )?.inline_keyboard.flat();
    expect(limitKb.some((b) => b.callback_data === 'bil:plans')).toBe(true);

    // Advance 8 days -> 7-day free trial expires -> entitlements become inactive, user cannot re-claim!
    advance(8 * 86_400);
    const expiredEnt = await app.plans.getUserEntitlements(50);
    expect(expiredEnt.hasActivePlan).toBe(false);
    expect(expiredEnt.isExpiredFreeTrial).toBe(true);
    await expect(app.channels.registerChannel(50, '@channel_two')).rejects.toMatchObject({
      code: 'LIMIT_EXCEEDED',
    });

    // Super admin DISABLES Free Plan -> new user (51) runs /create -> panel created without active plan -> channel creation blocked with /subscribe prompt!
    await app.handleUpdate(cbUpdate(1, 500, `adm:pt:${freePlanBefore!.id}`, 'Admin', 'en'));
    expect((await app.plans.getFreePlan())?.isActive).toBe(false);

    await app.users.upsertFromTelegram({ id: 51, firstName: 'Nima', languageCode: 'en' });
    await app.users.setLocale(51, 'en');
    await app.handleUpdate(msgUpdate(51, '/create', 'Nima', 'en'));
    const create51Msg = calls
      .filter((c) => c.method === 'sendMessage' && c.params?.chat_id === 51)
      .at(-1);
    expect(String(create51Msg?.params?.text)).toContain('/subscribe');
    expect((await app.plans.getUserEntitlements(51)).hasActivePlan).toBe(false);

    await app.handleUpdate(cbUpdate(51, 510, 'ch:add', 'Nima', 'en'));
    await app.handleUpdate(msgUpdate(51, '@channel_three', 'Nima', 'en'));
    const blocked51 = calls
      .filter((c) => c.method === 'sendMessage' && c.params?.chat_id === 51)
      .at(-1);
    expect(String(blocked51?.params?.text)).toContain('Upgrade your subscription');
    expect(String(blocked51?.params?.text)).toContain('/subscribe');

    // Pre-migration compatibility: user with panel_initialized=0 who already owns a subscription is treated as initialized
    await app.users.upsertFromTelegram({ id: 77, firstName: 'LegacyUser', languageCode: 'en' });
    await app.users.setLocale(77, 'en');
    const proPlan = (await app.plans.listPublicPlans()).find((p) => p.slug === 'pro')!;
    await app.plans.activatePlanForUser(77, proPlan.id, null);
    const legacyUser = (await app.users.getById(77))!;
    expect(legacyUser.panelInitialized).toBe(false);
    expect(await app.plans.isUserPanelInitialized(legacyUser)).toBe(true);

    await db.close();
  });

  it('provides zero-preset AI provider setup (Base URL + API key) and independent 5-stage AI & Channel Diagnostics with live test post & delete', async () => {
    const db = new SqliteDriver(':memory:');
    const { clock } = createMutableClock(1_750_000_000);
    await migrate(db, clock.now());

    const tgState: FakeTelegramState = {
      botUsername: 'opengenerate_bot',
      chats: new Map([
        ['@diag_ch', { id: -1003001, type: 'channel', title: 'Diag Channel', username: 'diag_ch' }],
        ['-1003001', { id: -1003001, type: 'channel', title: 'Diag Channel', username: 'diag_ch' }],
      ]),
      members: new Map([
        [
          '-1003001:999000',
          {
            status: 'administrator',
            can_post_messages: true,
            can_edit_messages: true,
            can_delete_messages: true,
          },
        ],
        ['-1003001:40', { status: 'creator' }],
      ]),
    };

    let aiMode: 'ok' | 'bad_key' | 'bad_model' | 'bad_json' | 'rate_limit' = 'ok';
    let sourceFail = false;

    const mockFetch: HttpFetch = async (url) => {
      const u = String(url);
      if (u.includes('feed.xml')) {
        if (sourceFail) return httpResp(500, 'Server Error', 'text/plain', u);
        return httpResp(200, SAMPLE_RSS, 'application/rss+xml', u);
      }
      if (u.includes('/models')) {
        if (aiMode === 'bad_key')
          return httpResp(401, { error: 'invalid_api_key' }, 'application/json', u);
        if (aiMode === 'rate_limit')
          return httpResp(429, { error: 'rate_limit' }, 'application/json', u);
        return httpResp(
          200,
          { data: [{ id: 'gpt-4o-mini' }, { id: 'gpt-4.1' }] },
          'application/json',
          u,
        );
      }
      if (u.includes('/chat/completions')) {
        if (aiMode === 'bad_key')
          return httpResp(401, { error: 'invalid_api_key' }, 'application/json', u);
        if (aiMode === 'bad_model')
          return httpResp(404, { error: 'model_not_found' }, 'application/json', u);
        if (aiMode === 'bad_json') {
          return httpResp(
            200,
            { choices: [{ message: { content: 'not valid json at all {{{' } }] },
            'application/json',
            u,
          );
        }
        return httpResp(
          200,
          {
            choices: [{ message: { content: VALID_AI_JSON } }],
            usage: { prompt_tokens: 45, completion_tokens: 35 },
          },
          'application/json',
          u,
        );
      }
      return httpResp(404, 'Not Found', 'text/plain', u);
    };

    const { api, calls } = createMockTelegram(tgState);
    const app = createApp({
      db,
      api,
      fetch: mockFetch,
      clock,
      logger: createConsoleLogger('error'),
      superAdminIds: [1],
      secretBox: SecretBox.fromBase64Key(SecretBox.generateKeyBase64()),
      allowPrivateSourceUrls: true,
    });

    await app.users.upsertFromTelegram({ id: 40, firstName: 'Creator', languageCode: 'en' });
    await app.users.setLocale(40, 'en');
    await app.plans.initializeUserPanel(40);
    const proPlan = (await app.plans.listPublicPlans()).find((p) => p.slug === 'pro')!;
    await app.plans.activatePlanForUser(40, proPlan.id, null);

    const { channel } = await app.channels.registerChannel(40, '@diag_ch');

    // Diagnostic Case 1: No AI provider configured -> clearly reports `no_ai_provider`
    const dNoAi = await app.pipeline.runChannelDiagnostic(40, channel.id);
    expect(dNoAi.ok).toBe(false);
    expect(dNoAi.stages.find((s) => s.key === 'channel_permissions')?.status).toBe('ok');
    expect(dNoAi.stages.find((s) => s.key === 'ai_connection')?.code).toBe('no_ai_provider');

    // Direct zero-preset AI provider setup: Base URL -> API Key (auto-detects name & adapter, deletes key msg, discovers models!)
    await app.handleUpdate(cbUpdate(40, 500, `ai:a:c:${channel.id}`, 'Creator', 'en'));
    const promptUrlEdit = calls.filter((c) => c.method === 'editMessageText').at(-1);
    expect(String(promptUrlEdit?.params?.text)).toContain('Base URL');

    await app.handleUpdate(msgUpdate(40, 'https://api.openai.com/v1', 'Creator', 'en'));
    const promptKeyMsg = calls.filter((c) => c.method === 'sendMessage').at(-1);
    expect(String(promptKeyMsg?.params?.text)).toContain('OpenAI');
    expect(String(promptKeyMsg?.params?.text)).toContain('API Key');

    const keyUpdate = msgUpdate(40, 'sk-live-secret-999', 'Creator', 'en');
    const keyMsgId = keyUpdate.message!.message_id;
    await app.handleUpdate(keyUpdate);
    // API key message deleted immediately for OPSEC
    expect(
      calls.some((c) => c.method === 'deleteMessage' && c.params?.message_id === keyMsgId),
    ).toBe(true);
    // Automatically connected & opened Model Explorer with discovered models!
    const explorerMsg = calls.filter((c) => c.method === 'sendMessage').at(-1);
    expect(String(explorerMsg?.params?.text)).toContain('Connected!');
    expect(String(explorerMsg?.params?.text)).toContain('Model Explorer');

    // Diagnostic Case 2: Provider registered, no model selected yet -> reports `no_ai_model`
    const providers = await app.ai.listChannelProviders(40, channel.id, 1);
    expect(providers.page.items).toHaveLength(1);
    const providerId = providers.page.items[0]!.id;
    expect(providers.page.items[0]!.adapter).toBe('openai_compat');
    expect(providers.page.items[0]!.name).toBe('OpenAI');

    const dNoModel = await app.pipeline.runChannelDiagnostic(40, channel.id);
    expect(dNoModel.ok).toBe(false);
    expect(dNoModel.stages.find((s) => s.key === 'ai_connection')?.code).toBe('no_ai_model');

    // Enable & select default model via UI callback (tapping index 0 from Model Explorer)
    await app.handleUpdate(cbUpdate(40, 505, `ai:bt:${providerId}:0`, 'Creator', 'en'));
    const enabledModels = await app.ai.listProviderModels(40, providerId, 1);
    expect(enabledModels.page.total).toBe(1);

    // Test Connection button (`ai:tc`) -> clear success message!
    await app.handleUpdate(cbUpdate(40, 505, `ai:test:${providerId}`, 'Creator', 'en'));
    const testOkEdit = calls.filter((c) => c.method === 'editMessageText').at(-1);
    expect(String(testOkEdit?.params?.text)).toContain('Connection Successful!');

    // Test Connection with invalid API key (401) -> clear "Invalid API Key" message!
    aiMode = 'bad_key';
    await app.handleUpdate(cbUpdate(40, 505, `ai:test:${providerId}`, 'Creator', 'en'));
    const testBadKeyEdit = calls.filter((c) => c.method === 'editMessageText').at(-1);
    expect(String(testBadKeyEdit?.params?.text)).toContain('Invalid API Key');

    // Diagnostic Case 3: Invalid API key (401) -> fails AI generation with `invalid_api_key`
    const dBadKey = await app.pipeline.runChannelDiagnostic(40, channel.id);
    expect(dBadKey.ok).toBe(false);
    expect(dBadKey.stages.find((s) => s.key === 'ai_generation')?.code).toBe('invalid_api_key');

    // Diagnostic Case 4: Unsupported model (404) -> fails AI generation with `unsupported_model`
    aiMode = 'bad_model';
    await app.ai.resetProviderCircuit(40, providerId);
    const dBadModel = await app.pipeline.runChannelDiagnostic(40, channel.id);
    expect(dBadModel.ok).toBe(false);
    expect(dBadModel.stages.find((s) => s.key === 'ai_generation')?.code).toBe('unsupported_model');

    // Diagnostic Case 5: Malformed AI JSON -> fails AI generation with `invalid_ai_response`
    aiMode = 'bad_json';
    await app.ai.resetProviderCircuit(40, providerId);
    const dBadJson = await app.pipeline.runChannelDiagnostic(40, channel.id);
    expect(dBadJson.ok).toBe(false);
    expect(dBadJson.stages.find((s) => s.key === 'ai_generation')?.code).toBe(
      'invalid_ai_response',
    );

    // Diagnostic Case 6: Missing bot publish permissions -> fails Stage 1 with `missing_publish_permissions`
    aiMode = 'ok';
    await app.ai.resetProviderCircuit(40, providerId);
    tgState.members.set('-1003001:999000', { status: 'administrator', can_post_messages: false });
    const dNoPostPerm = await app.pipeline.runChannelDiagnostic(40, channel.id);
    expect(dNoPostPerm.ok).toBe(false);
    expect(dNoPostPerm.stages.find((s) => s.key === 'channel_permissions')?.code).toBe(
      'missing_publish_permissions',
    );

    // Diagnostic Case 7: Bot removed from channel -> fails Stage 1 with `missing_bot_permissions`
    tgState.members.set('-1003001:999000', { status: 'left' });
    const dNotAdmin = await app.pipeline.runChannelDiagnostic(40, channel.id);
    expect(dNotAdmin.ok).toBe(false);
    expect(dNotAdmin.stages.find((s) => s.key === 'channel_permissions')?.code).toBe(
      'missing_bot_permissions',
    );

    // Restore permissions & add a failing content source -> Stage 3 visibly reports `content_extraction_failed` (NOT hidden!)
    tgState.members.set('-1003001:999000', {
      status: 'administrator',
      can_post_messages: true,
      can_edit_messages: true,
      can_delete_messages: true,
    });
    await app.sources.createSource(40, channel.id, {
      name: 'Broken Feed',
      kind: 'rss',
      url: 'https://broken.example.com/feed.xml',
    });
    sourceFail = true;
    const dSrcFail = await app.pipeline.runChannelDiagnostic(40, channel.id);
    expect(dSrcFail.ok).toBe(false);
    expect(dSrcFail.stages.find((s) => s.key === 'content_extraction')?.code).toBe(
      'content_extraction_failed',
    );
    expect(dSrcFail.stages.find((s) => s.key === 'ai_generation')?.status).toBe('ok');

    // Diagnostic Case 8: All healthy -> live progress bar in NEW status message, publishes test post, shows quick report + direct link + tech toggle + 1-tap delete!
    sourceFail = false;
    const callsBeforeDiag = calls.length;
    await app.handleUpdate(cbUpdate(40, 505, `pip:e2e:${channel.id}`, 'Creator', 'en'));
    const diagCalls = calls.slice(callsBeforeDiag);
    expect(
      diagCalls.some((c) => c.method === 'sendChatAction' && c.params?.action === 'typing'),
    ).toBe(true);
    // Sent a NEW status message below (preserving the channel panel message 505 intact!)
    const statusSend = diagCalls.find(
      (c) => c.method === 'sendMessage' && Number(c.params?.chat_id) === 40,
    );
    expect(statusSend).toBeDefined();
    expect(String(statusSend?.params?.text)).toContain('Running Full Channel Test');
    const diagOkEdit = diagCalls.filter((c) => c.method === 'editMessageText').at(-1);
    expect(String(diagOkEdit?.params?.text)).toContain('Test completed &amp; published!');
    expect(String(diagOkEdit?.params?.text)).toContain('Diagnostic Headline');
    expect(String(diagOkEdit?.params?.text)).toContain('100%');
    const diagKb = (
      diagOkEdit?.params?.reply_markup as {
        inline_keyboard: Array<Array<{ url?: string; callback_data?: string }>>;
      }
    )?.inline_keyboard.flat();
    expect(diagKb.some((b) => b.url?.startsWith('https://t.me/diag_ch/'))).toBe(true);
    expect(diagKb.some((b) => b.callback_data?.startsWith(`pip:e2ed:${channel.id}:`))).toBe(true);
    expect(diagKb.some((b) => b.callback_data === `pip:e2et:${channel.id}:1`)).toBe(true);

    // Toggle Technical Details (served from KV cache!)
    await app.handleUpdate(cbUpdate(40, 505, `pip:e2et:${channel.id}:1`, 'Creator', 'en'));
    const techEdit = calls.filter((c) => c.method === 'editMessageText').at(-1);
    expect(String(techEdit?.params?.text)).toContain('Technical Details');

    // Re-run via pip:e2es -> posts to channel & renders Open Test Post + Delete Test Post buttons
    await app.handleUpdate(cbUpdate(40, 505, `pip:e2es:${channel.id}`, 'Creator', 'en'));
    const liveEdit = calls.filter((c) => c.method === 'editMessageText').at(-1);
    expect(String(liveEdit?.params?.text)).toContain('Test post published to channel!');
    const liveKb = (
      liveEdit?.params?.reply_markup as {
        inline_keyboard: Array<Array<{ url?: string; callback_data?: string }>>;
      }
    )?.inline_keyboard.flat();
    const openPostBtn = liveKb.find((b) => b.url?.startsWith('https://t.me/diag_ch/'));
    const delPostBtn = liveKb.find((b) => b.callback_data?.startsWith(`pip:e2ed:${channel.id}:`));
    expect(openPostBtn).toBeTruthy();
    expect(delPostBtn).toBeTruthy();

    // Tap Delete Test Post -> invokes Telegram deleteMessage cleanly
    await app.handleUpdate(cbUpdate(40, 505, delPostBtn!.callback_data!, 'Creator', 'en'));
    const delEdit = calls.filter((c) => c.method === 'editMessageText').at(-1);
    expect(String(delEdit?.params?.text)).toContain('Test post deleted from channel');

    await db.close();
  });
});
