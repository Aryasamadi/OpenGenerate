import type { InlineKeyboardButton, Update } from '@grammyjs/types';
import { describe, expect, it } from 'vitest';
import { SqliteDriver } from '../../node/src/drivers/sqlite.js';
import {
  assembleTelegramPost,
  type BotApi,
  type Clock,
  createApp,
  createConsoleLogger,
  DEFAULT_CONTENT_CONFIG,
  type HttpFetch,
  type HttpResponseLike,
  migrate,
  SecretBox,
} from '../src/index.js';
import { TelegramApiError } from '../src/telegram/api.js';

interface RecordedApiCall {
  method: string;
  params?: Record<string, unknown>;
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

function createHarness(opts?: { httpFetch?: HttpFetch; botUsername?: string }): {
  api: BotApi;
  calls: RecordedApiCall[];
  chats: Map<string, { id: number; type: 'channel'; title: string; username?: string }>;
  members: Map<
    string,
    {
      status: 'creator' | 'administrator' | 'member' | 'left';
      can_post_messages?: boolean;
      can_edit_messages?: boolean;
      can_delete_messages?: boolean;
    }
  >;
  clock: Clock;
  httpFetch: HttpFetch;
} {
  const calls: RecordedApiCall[] = [];
  const chats = new Map<
    string,
    { id: number; type: 'channel'; title: string; username?: string }
  >();
  const members = new Map<
    string,
    {
      status: 'creator' | 'administrator' | 'member' | 'left';
      can_post_messages?: boolean;
      can_edit_messages?: boolean;
      can_delete_messages?: boolean;
    }
  >();
  let nextMsgId = 700;
  let nowSec = 1_765_000_000;
  const clock: Clock = { now: () => nowSec++ };

  const api: BotApi = {
    async call(method, params) {
      calls.push({ method, params: params as Record<string, unknown> | undefined });
      if (method === 'getMe') {
        return {
          id: 999000,
          is_bot: true,
          first_name: 'OpenGenerateBot',
          username: opts?.botUsername ?? 'opengenerate_bot',
        } as never;
      }
      if (
        method === 'setMyCommands' ||
        method === 'sendChatAction' ||
        method === 'answerCallbackQuery' ||
        method === 'deleteMessage'
      ) {
        return true as never;
      }
      if (method === 'getChat') {
        const key = String((params as { chat_id: string | number }).chat_id);
        const found = chats.get(key);
        if (!found) throw new TelegramApiError('getChat', 400, 'chat not found');
        return found as never;
      }
      if (method === 'getChatMember') {
        const p = params as { chat_id: string | number; user_id: number };
        const found = members.get(`${p.chat_id}:${p.user_id}`);
        if (!found) return { status: 'left' } as never;
        return found as never;
      }
      if (method === 'sendMessage' || method === 'sendPhoto' || method === 'sendVideo') {
        const mid = ++nextMsgId;
        return {
          message_id: mid,
          date: nowSec,
          chat: { id: (params as { chat_id: number }).chat_id, type: 'private' },
        } as never;
      }
      if (method === 'editMessageText') {
        return {
          message_id: (params as { message_id: number }).message_id,
          date: nowSec,
          chat: { id: (params as { chat_id: number }).chat_id, type: 'private' },
        } as never;
      }
      return true as never;
    },
  };

  const httpFetch: HttpFetch =
    opts?.httpFetch ??
    (async (url) => {
      return httpResp(404, { error: `Unhandled mock URL: ${url}` });
    });

  return { api, calls, chats, members, clock, httpFetch };
}

let updateSeq = 90_000;
function msgUpdate(userId: number, text: string, firstName = 'Sara', lang = 'fa'): Update {
  const id = ++updateSeq;
  return {
    update_id: id,
    message: {
      message_id: id,
      date: 1_765_000_000,
      chat: { id: userId, type: 'private' },
      from: { id: userId, is_bot: false, first_name: firstName, language_code: lang },
      text,
    },
  } as Update;
}

function photoUpdate(userId: number, fileId: string, caption?: string): Update {
  const id = ++updateSeq;
  return {
    update_id: id,
    message: {
      message_id: id,
      date: 1_765_000_000,
      chat: { id: userId, type: 'private' },
      from: { id: userId, is_bot: false, first_name: 'Sara', language_code: 'fa' },
      photo: [{ file_id: fileId, file_unique_id: `${fileId}_u`, width: 640, height: 480 }],
      ...(caption !== undefined ? { caption } : {}),
    },
  } as Update;
}

function cbUpdate(userId: number, messageId: number, data: string, firstName = 'Sara'): Update {
  const id = ++updateSeq;
  return {
    update_id: id,
    callback_query: {
      id: `cb_${id}`,
      from: { id: userId, is_bot: false, first_name: firstName, language_code: 'fa' },
      chat_instance: 'ci',
      data,
      message: {
        message_id: messageId,
        date: 1_765_000_000,
        chat: { id: userId, type: 'private' },
      },
    },
  } as Update;
}

function assertBinaryRows(kb: InlineKeyboardButton[][] | undefined, label: string): void {
  expect(kb, `${label} should render an inline keyboard`).toBeDefined();
  for (const row of kb ?? []) {
    // Only compact pagination rows (`◀️ Prev` / `1/3` / `Next ▶️`) may ever have 3 cells
    const isPaginationRow = row.some((b) => 'callback_data' in b && b.callback_data === 'noop');
    if (!isPaginationRow) {
      expect(row.length, `${label} has row with ${row.length} buttons`).toBeLessThanOrEqual(2);
    }
  }
}

describe('UX Enhancements v2 — Full Acceptance Suite', () => {
  it('publishes site photo with <=1024 rich HTML caption + inline «بیشتر…» link (NO button) and serves distinct ~4000-char deep article in bot with typing', async () => {
    const deepSections = [
      '<b>📌 تحلیل جامع تحول جدید هوش مصنوعی در ۲۰۲۶</b>',
      '',
      '<b>🔍 جزئیات فنی و معماری</b>',
      `<blockquote>${'این گزارش بررسی می‌کند که چگونه مدل‌های نسل جدید با کاهش چشمگیر مصرف انرژی و افزایش سرعت استنتاج، زیرساخت رسانه‌های دیجیتال را متحول کرده‌اند. '.repeat(8)}</blockquote>`,
      '',
      '<b>📊 نکات کلیدی برای مدیران کانال</b>',
      `▫️ <b>ساختار دو‌لایه:</b> ${'ارائه چکیده چشم‌نواز در کانال و انتقال جزئیات تحلیلی به مقاله عمیق باعث افزایش تعامل مخاطبان می‌شود. '.repeat(7)}`,
      `▫️ <b>کیفیت بصری:</b> ${'حفظ تصویر اصلی خبر همراه با قالب‌بندی استاندارد HTML نرخ مطالعه پست‌ها را به‌طور محسوسی بالا می‌برد. '.repeat(7)}`,
      '',
      '<b>💡 جمع‌بندی و چشم‌انداز آینده</b>',
      'تیم‌های محتوایی که از این الگو استفاده می‌کنند می‌توانند بدون شلوغ کردن کانال، عمق تحلیلی بی‌نظیری در اختیار مخاطبان علاقه‌مند بگذارند.',
    ].join('\n');

    const harness = createHarness({
      httpFetch: async (url) => {
        if (url.includes('feed.xml')) {
          return httpResp(
            200,
            `<?xml version="1.0"?>
            <rss version="2.0"><channel><title>Tech FA</title>
            <item>
              <title>AI Infrastructure Breakthrough</title>
              <link>https://news.example.com/ai-2026</link>
              <description>Short summary in RSS feed.</description>
            </item></channel></rss>`,
            'application/xml',
            url,
          );
        }
        if (url.includes('news.example.com/ai-2026')) {
          return httpResp(
            200,
            `<html><head>
              <meta property="og:image" content="https://cdn.example.com/hero.jpg" />
            </head><body><article><p>Full article body about AI infrastructure breakthroughs in 2026 with benchmark details and industry impact.</p></article></body></html>`,
            'text/html',
            url,
          );
        }
        if (url.includes('/chat/completions')) {
          return httpResp(200, {
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    title: 'جهش بزرگ در زیرساخت هوش مصنوعی ۲۰۲۶',
                    body: '<blockquote>نسل جدید مدل‌ها با سرعت دو برابر و مصرف نصف معرفی شد.</blockquote>\n\n▫️ <b>کاهش هزینه:</b> پردازش سریع‌تر برای رسانه‌ها\n▫️ <b>دقت بالاتر:</b> درک بهتر زبان فارسی',
                    deep_article: deepSections,
                    hashtags: ['هوش_مصنوعی', 'فناوری'],
                    category: 'technology',
                    relevance_score: 95,
                    is_ad: false,
                    ad_reason: null,
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 180, completion_tokens: 420 },
          });
        }
        return httpResp(404, {});
      },
    });

    const db = new SqliteDriver(':memory:');
    await migrate(db, harness.clock.now());
    const app = createApp({
      db,
      api: harness.api,
      fetch: harness.httpFetch,
      clock: harness.clock,
      logger: createConsoleLogger('error'),
      superAdminIds: [1],
      secretBox: SecretBox.fromBase64Key(SecretBox.generateKeyBase64()),
      allowPrivateSourceUrls: true,
    });

    harness.chats.set('-1009911', {
      id: -1009911,
      type: 'channel',
      title: 'تک‌نیوز',
      username: 'technews_fa',
    });
    harness.members.set('-1009911:999000', {
      status: 'administrator',
      can_post_messages: true,
      can_edit_messages: true,
      can_delete_messages: true,
    });
    harness.members.set('-1009911:10', { status: 'creator' });

    await app.users.upsertFromTelegram({
      id: 1,
      firstName: 'Admin',
      languageCode: 'en',
      isBootstrapSuperAdmin: true,
    });
    await app.users.upsertFromTelegram({ id: 10, firstName: 'Sara', languageCode: 'fa' });
    await app.users.setLocale(10, 'fa');
    await app.plans.initializeUserPanel(10);
    const pubProv = await app.ai.createProvider(1, {
      scope: 'public',
      name: 'MockAI',
      adapter: 'openai_compat',
      baseUrl: 'https://ai.example.com/v1',
      apiKey: 'sk-test',
      initialModelId: 'gpt-4.1',
    });
    expect(pubProv.id).toBeGreaterThan(0);

    const { channel } = await app.channels.registerChannel(10, -1009911);
    await app.channels.updatePublishingSettings(10, channel.id, {
      language: 'fa',
      publishMode: 'manual',
    });
    await app.channels.updateContentConfig(10, channel.id, {
      continueReadingEnabled: true,
      hashtagsEnabled: true,
    });
    const src = await app.sources.createSource(10, channel.id, {
      name: 'Tech Feed',
      kind: 'rss',
      url: 'https://news.example.com/feed.xml',
    });
    await app.sources.pollSourceManual(10, src.id);
    const items = await app.sources.listChannelItems(10, channel.id, 'all', 1);
    expect(items.items[0]?.media[0]?.url).toBe('https://cdn.example.com/hero.jpg');

    const processed = await app.pipeline.processItem(items.items[0]!.id, {
      manual: true,
      actorId: 10,
    });
    expect(processed.post?.deepArticleHtml).toContain('جزئیات فنی و معماری');

    const pub = await app.pipeline.approvePost(10, processed.post!.id, { publishNow: true });
    expect(pub.status).toBe('published');
    if (pub.status !== 'published') throw new Error('Expected published');

    // Channel post MUST be sent via sendPhoto with <=1024-char rich caption, inline «بیشتر…» anchor, and NO inline keyboard button!
    const photoCall = harness.calls
      .filter((c) => c.method === 'sendPhoto' && Number(c.params?.chat_id) === -1009911)
      .at(-1);
    expect(photoCall).toBeDefined();
    expect(photoCall?.params?.photo).toBe('https://cdn.example.com/hero.jpg');
    expect(photoCall?.params?.reply_markup).toBeUndefined();
    const caption = String(photoCall?.params?.caption ?? '');
    expect(caption.length).toBeLessThanOrEqual(1024);
    expect(caption).toContain('<blockquote>');
    expect(caption).toContain(`href="https://t.me/opengenerate_bot?start=art_${pub.articleToken}"`);
    expect(caption).toContain('<b>بیشتر…</b>');

    // Reader clicks inline «بیشتر…» deep link -> triggers typing & receives DISTINCT rich ~4000-char deep article!
    const beforeReader = harness.calls.length;
    await app.handleUpdate(msgUpdate(200, `/start art_${pub.articleToken}`, 'Reader', 'fa'));
    const readerCalls = harness.calls.slice(beforeReader);
    expect(
      readerCalls.some(
        (c) =>
          c.method === 'sendChatAction' &&
          c.params?.action === 'typing' &&
          Number(c.params?.chat_id) === 200,
      ),
    ).toBe(true);
    const readerMsg = readerCalls.find(
      (c) => c.method === 'sendMessage' && Number(c.params?.chat_id) === 200,
    );
    const deepText = String(readerMsg?.params?.text ?? '');
    expect(deepText).toContain('تحلیل جامع تحول جدید هوش مصنوعی');
    expect(deepText).toContain('جزئیات فنی و معماری');
    expect(deepText).toContain('ساختار دو‌لایه');
    expect(deepText.length).toBeGreaterThan(1500);
    expect(deepText.length).toBeLessThanOrEqual(4096);

    await db.close();
  });

  it('keeps previous menu open on repeated /start, enforces free BYOK strict priority order, and validates /transfer, settings position, free-form language/style, hashtags, plan wizard & manual payment', async () => {
    let primaryFail = false;
    let secondaryFail = false;

    const harness = createHarness({
      httpFetch: async (url) => {
        if (url.includes('primary-byok.example.com')) {
          if (primaryFail) return httpResp(503, { error: { message: 'Primary down' } });
          return httpResp(200, {
            choices: [{ message: { content: 'From Primary BYOK' } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          });
        }
        if (url.includes('backup-byok.example.com')) {
          if (secondaryFail) return httpResp(503, { error: { message: 'Backup down' } });
          return httpResp(200, {
            choices: [{ message: { content: 'From Backup BYOK' } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          });
        }
        if (url.includes('platform-public.example.com')) {
          return httpResp(200, {
            choices: [{ message: { content: 'From Platform Public' } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          });
        }
        return httpResp(404, {});
      },
    });

    const db = new SqliteDriver(':memory:');
    await migrate(db, harness.clock.now());
    const app = createApp({
      db,
      api: harness.api,
      fetch: harness.httpFetch,
      clock: harness.clock,
      logger: createConsoleLogger('error'),
      superAdminIds: [1],
      secretBox: SecretBox.fromBase64Key(SecretBox.generateKeyBase64()),
      allowPrivateSourceUrls: true,
    });

    harness.chats.set('-1007771', {
      id: -1007771,
      type: 'channel',
      title: 'کانال آزمایشی',
      username: 'demo_fa_ch',
    });
    harness.members.set('-1007771:999000', {
      status: 'administrator',
      can_post_messages: true,
      can_edit_messages: true,
      can_delete_messages: true,
    });
    harness.members.set('-1007771:10', { status: 'creator' });

    await app.users.upsertFromTelegram({
      id: 1,
      firstName: 'Admin',
      languageCode: 'fa',
      isBootstrapSuperAdmin: true,
    });
    await app.users.setLocale(1, 'fa');

    // 1. New user starts -> chooses Persian -> creates panel -> repeated /start leaves previous menu open!
    await app.handleUpdate(msgUpdate(10, '/start', 'Sara', 'fa'));
    await app.handleUpdate(cbUpdate(10, 701, 'lang:fa', 'Sara'));
    await app.handleUpdate(cbUpdate(10, 701, 'onb:create', 'Sara'));

    const beforeStart2 = harness.calls.length;
    await app.handleUpdate(msgUpdate(10, '/start', 'Sara', 'fa'));
    const start2Calls = harness.calls.slice(beforeStart2);
    expect(start2Calls.some((c) => c.method === 'deleteMessage')).toBe(false);
    const homeMsg1 = start2Calls.find(
      (c) => c.method === 'sendMessage' && Number(c.params?.chat_id) === 10,
    );
    expect(homeMsg1).toBeDefined();
    expect(String(homeMsg1?.params?.text)).toContain('/help');
    expect(String(homeMsg1?.params?.text)).not.toContain('/subscribe');
    assertBinaryRows(
      (homeMsg1?.params?.reply_markup as { inline_keyboard: InlineKeyboardButton[][] })
        ?.inline_keyboard,
      'Home Menu',
    );

    const beforeStart3 = harness.calls.length;
    await app.handleUpdate(msgUpdate(10, '/start', 'Sara', 'fa'));
    expect(harness.calls.slice(beforeStart3).some((c) => c.method === 'deleteMessage')).toBe(false);

    // Rich non-technical /help mentions /transfer & free BYOK
    await app.handleUpdate(msgUpdate(10, '/help', 'Sara', 'fa'));
    const helpMsg = harness.calls
      .filter((c) => c.method === 'sendMessage' && Number(c.params?.chat_id) === 10)
      .at(-1);
    expect(String(helpMsg?.params?.text)).toContain('/transfer');
    expect(String(helpMsg?.params?.text)).toContain('بیشتر…');

    // 2. Register channel -> verify Channels List has NO ownership button -> /transfer opens Transfer Hub
    const { channel } = await app.channels.registerChannel(10, -1007771);
    await app.handleUpdate(cbUpdate(10, 701, 'channels', 'Sara'));
    const chListEdit = harness.calls.filter((c) => c.method === 'editMessageText').at(-1);
    const chListKb = (
      chListEdit?.params?.reply_markup as { inline_keyboard: InlineKeyboardButton[][] }
    )?.inline_keyboard;
    assertBinaryRows(chListKb, 'Channels List');
    expect(chListKb.flat().some((b) => 'callback_data' in b && b.callback_data === 'ch:own')).toBe(
      false,
    );

    await app.handleUpdate(msgUpdate(10, '/transfer', 'Sara', 'fa'));
    const transferMsg = harness.calls
      .filter((c) => c.method === 'sendMessage' && Number(c.params?.chat_id) === 10)
      .at(-1);
    const transferKb = (
      transferMsg?.params?.reply_markup as { inline_keyboard: InlineKeyboardButton[][] }
    )?.inline_keyboard;
    assertBinaryRows(transferKb, '/transfer Hub');
    expect(
      transferKb
        .flat()
        .some((b) => 'callback_data' in b && b.callback_data === `ch:trn:${channel.id}`),
    ).toBe(true);
    expect(
      transferKb.flat().some((b) => 'callback_data' in b && b.callback_data === 'ch:clm'),
    ).toBe(true);

    // 3. Channel Detail has Channel Settings at TOP-LEFT (Row 0, Index 0)!
    await app.handleUpdate(cbUpdate(10, 701, `ch:v:${channel.id}`, 'Sara'));
    const detailEdit = harness.calls.filter((c) => c.method === 'editMessageText').at(-1);
    const detailKb = (
      detailEdit?.params?.reply_markup as { inline_keyboard: InlineKeyboardButton[][] }
    )?.inline_keyboard;
    assertBinaryRows(detailKb, 'Channel Detail');
    const topLeft = detailKb[0]?.[0];
    expect(topLeft && 'callback_data' in topLeft ? topLeft.callback_data : '').toBe(
      `ch:cfg:${channel.id}`,
    );

    // 4. Free-form output language ("فارسی عامیانه"), localized & custom style, hashtags toggle, default guides & popups
    await app.handleUpdate(cbUpdate(10, 701, `ch:lg:${channel.id}`, 'Sara'));
    const langPickEdit = harness.calls.filter((c) => c.method === 'editMessageText').at(-1);
    assertBinaryRows(
      (langPickEdit?.params?.reply_markup as { inline_keyboard: InlineKeyboardButton[][] })
        ?.inline_keyboard,
      'Language Picker',
    );
    await app.handleUpdate(msgUpdate(10, 'فارسی عامیانه', 'Sara', 'fa'));
    expect((await app.channels.getChannelForActor(10, channel.id)).language).toBe('فارسی عامیانه');

    await app.handleUpdate(cbUpdate(10, 701, `ch:st:${channel.id}`, 'Sara'));
    const stylePickEdit = harness.calls.filter((c) => c.method === 'editMessageText').at(-1);
    const stylePickKb = (
      stylePickEdit?.params?.reply_markup as { inline_keyboard: InlineKeyboardButton[][] }
    )?.inline_keyboard;
    assertBinaryRows(stylePickKb, 'Style Picker');
    expect(stylePickKb.flat().some((b) => b.text.includes('صمیمی و محاوره‌ای'))).toBe(true);
    await app.handleUpdate(msgUpdate(10, 'صمیمی و داستانی با مثال ساده', 'Sara', 'fa'));
    expect((await app.channels.getChannelForActor(10, channel.id)).contentConfig.customStyle).toBe(
      'صمیمی و داستانی با مثال ساده',
    );

    // Hashtags toggle OFF + toast popup + formatter omits hashtags
    const beforeHashToggle = harness.calls.length;
    await app.handleUpdate(cbUpdate(10, 701, `ch:ht:${channel.id}`, 'Sara'));
    expect(
      (await app.channels.getChannelForActor(10, channel.id)).contentConfig.hashtagsEnabled,
    ).toBe(false);
    const hashToast = harness.calls
      .slice(beforeHashToggle)
      .find((c) => c.method === 'answerCallbackQuery');
    expect(String(hashToast?.params?.text ?? '')).toContain('هشتگ');

    const noHashPost = assembleTelegramPost({
      title: 'تست بدون هشتگ',
      bodyHtml: 'متن ساده تست',
      hashtags: ['هوش_مصنوعی', 'فناوری'],
      sourceUrl: null,
      language: 'fa',
      config: { ...DEFAULT_CONTENT_CONFIG, hashtagsEnabled: false },
      mediaType: null,
      mediaUrl: null,
    });
    expect(noHashPost.renderedHtml).not.toContain('#هوش_مصنوعی');

    // AI instructions prompt shows default editorial guide + 1-tap reset button
    await app.handleUpdate(cbUpdate(10, 701, `ch:pr:${channel.id}`, 'Sara'));
    const promptEdit = harness.calls.filter((c) => c.method === 'editMessageText').at(-1);
    expect(String(promptEdit?.params?.text)).toContain('پیش‌فرض');
    const promptKb = (
      promptEdit?.params?.reply_markup as { inline_keyboard: InlineKeyboardButton[][] }
    )?.inline_keyboard;
    expect(
      promptKb
        .flat()
        .some((b) => 'callback_data' in b && b.callback_data === `ch:rst:${channel.id}:pr`),
    ).toBe(true);

    // 5. Free BYOK strict routing priority: Channel Primary (p=10) -> Channel Backup (p=20) -> Public (p=1!) LAST
    await app.ai.createProvider(1, {
      scope: 'public',
      name: 'Platform Public',
      adapter: 'openai_compat',
      baseUrl: 'https://platform-public.example.com/v1',
      apiKey: 'pub-key',
      priority: 1,
      initialModelId: 'pub-model',
    });
    const userPrimary = await app.ai.createProvider(10, {
      scope: 'channel',
      channelId: channel.id,
      name: 'User Primary',
      adapter: 'openai_compat',
      baseUrl: 'https://primary-byok.example.com/v1',
      apiKey: 'u1-key',
      priority: 10,
      initialModelId: 'u1-model',
    });
    const userBackup = await app.ai.createProvider(10, {
      scope: 'channel',
      channelId: channel.id,
      name: 'User Backup',
      adapter: 'openai_compat',
      baseUrl: 'https://backup-byok.example.com/v1',
      apiKey: 'u2-key',
      priority: 20,
      initialModelId: 'u2-model',
    });

    const r1 = await app.ai.complete({
      channelId: channel.id,
      operation: 'process',
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(r1.providerId).toBe(userPrimary.id);
    expect(r1.providerScope).toBe('channel');

    primaryFail = true;
    const r2 = await app.ai.complete({
      channelId: channel.id,
      operation: 'process',
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(r2.providerId).toBe(userBackup.id);
    expect(r2.providerScope).toBe('channel');

    secondaryFail = true;
    const r3 = await app.ai.complete({
      channelId: channel.id,
      operation: 'process',
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(r3.providerScope).toBe('public');
    expect(r3.text).toBe('From Platform Public');

    // 6. Admin 9-step Plan Creation Wizard (one input per step, NO allowPrivateAi toggle!)
    await app.handleUpdate(cbUpdate(1, 710, 'adm:pa', 'Admin')); // Step 1: FA name
    await app.handleUpdate(msgUpdate(1, 'طلایی', 'Admin', 'fa')); // Step 2: EN name
    await app.handleUpdate(msgUpdate(1, 'Gold', 'Admin', 'fa')); // Step 3: price
    await app.handleUpdate(cbUpdate(1, 710, 'adm:paw:prc:250', 'Admin')); // Step 4: duration
    await app.handleUpdate(cbUpdate(1, 710, 'adm:paw:dur:30', 'Admin')); // Step 5: channels
    await app.handleUpdate(cbUpdate(1, 710, 'adm:paw:ch:5', 'Admin')); // Step 6: sources
    await app.handleUpdate(cbUpdate(1, 710, 'adm:paw:src:10', 'Admin')); // Step 7: posts
    await app.handleUpdate(cbUpdate(1, 710, 'adm:paw:pub:50', 'Admin')); // Step 8: AI (typed!)
    await app.handleUpdate(msgUpdate(1, '200', 'Admin', 'fa')); // Step 9: Q&A
    await app.handleUpdate(cbUpdate(1, 710, 'adm:paw:qa:1', 'Admin')); // Finish!

    const allPlans = await app.plans.listAllPlans(1);
    const goldPlan = allPlans.find((p) => p.nameEn === 'Gold');
    expect(goldPlan).toBeDefined();
    expect(goldPlan?.nameFa).toBe('طلایی');
    expect(goldPlan?.priceStars).toBe(250);
    expect(goldPlan?.durationDays).toBe(30);
    expect(goldPlan?.maxChannels).toBe(5);
    expect(goldPlan?.allowPrivateAi).toBe(true);
    expect(goldPlan?.allowDiscussionQa).toBe(true);

    // Admin Plan Detail has NO Private AI toggle (`adm:pf:...:pa`) and strictly binary keyboard
    await app.handleUpdate(cbUpdate(1, 710, `adm:pv:${goldPlan!.id}`, 'Admin'));
    const adminPlanEdit = harness.calls.filter((c) => c.method === 'editMessageText').at(-1);
    const adminPlanKb = (
      adminPlanEdit?.params?.reply_markup as { inline_keyboard: InlineKeyboardButton[][] }
    )?.inline_keyboard;
    assertBinaryRows(adminPlanKb, 'Admin Plan Detail');
    expect(
      adminPlanKb.flat().some((b) => 'callback_data' in b && b.callback_data?.endsWith(':pa')),
    ).toBe(false);

    // 7. Manual Payment Flow: admin enables & configures custom payment text -> user clicks Manual Payment -> sends photo-only receipt (no caption!)
    await app.handleUpdate(cbUpdate(1, 710, 'adm:rcm', 'Admin')); // toggle manual receipts ON
    await app.handleUpdate(cbUpdate(1, 710, 'adm:rcif', 'Admin')); // edit FA payment text
    await app.handleUpdate(
      msgUpdate(
        1,
        'مبلغ {amount} استارز برای پلن {plan} را به کارت 6037-9911-2233-4455 واریز کنید.',
        'Admin',
        'fa',
      ),
    );

    // User views Gold plan -> sees "💳 پرداخت دستی" (`bil:mpay:<id>`)
    await app.handleUpdate(cbUpdate(10, 701, `bil:plan:${goldPlan!.id}`, 'Sara'));
    const userPlanEdit = harness.calls.filter((c) => c.method === 'editMessageText').at(-1);
    const userPlanKb = (
      userPlanEdit?.params?.reply_markup as { inline_keyboard: InlineKeyboardButton[][] }
    )?.inline_keyboard;
    assertBinaryRows(userPlanKb, 'User Plan Detail');
    expect(
      userPlanKb
        .flat()
        .some((b) => 'callback_data' in b && b.callback_data === `bil:mpay:${goldPlan!.id}`),
    ).toBe(true);

    // User taps Manual Payment -> sees custom card number with substituted amount & "📤 ارسال رسید" button
    await app.handleUpdate(cbUpdate(10, 701, `bil:mpay:${goldPlan!.id}`, 'Sara'));
    const mpayEdit = harness.calls.filter((c) => c.method === 'editMessageText').at(-1);
    expect(String(mpayEdit?.params?.text)).toContain('6037-9911-2233-4455');
    expect(String(mpayEdit?.params?.text)).toContain('250');
    expect(String(mpayEdit?.params?.text)).toContain('طلایی');
    const mpayKb = (mpayEdit?.params?.reply_markup as { inline_keyboard: InlineKeyboardButton[][] })
      ?.inline_keyboard;
    assertBinaryRows(mpayKb, 'Manual Payment Screen');
    expect(
      mpayKb
        .flat()
        .some((b) => 'callback_data' in b && b.callback_data === `bil:subr:${goldPlan!.id}`),
    ).toBe(true);

    // User taps "ارسال رسید" and sends PHOTO ONLY (no caption!) -> succeeds!
    await app.handleUpdate(cbUpdate(10, 701, `bil:subr:${goldPlan!.id}`, 'Sara'));
    await app.handleUpdate(photoUpdate(10, 'receipt_photo_only_123'));
    const receipts = await app.billing.listUserReceipts(10, 1);
    expect(receipts.total).toBe(1);
    expect(receipts.items[0]?.fileId).toBe('receipt_photo_only_123');
    expect(receipts.items[0]?.amount).toBe(250);

    // Admin clears manual payment text -> empty custom instructions still works cleanly!
    await app.handleUpdate(cbUpdate(1, 710, 'adm:rcic:fa', 'Admin'));
    expect((await app.billing.getManualReceiptsConfig()).instructionsFa).toBe('');
    await app.handleUpdate(cbUpdate(10, 701, `bil:mpay:${goldPlan!.id}`, 'Sara'));
    const emptyMpayEdit = harness.calls.filter((c) => c.method === 'editMessageText').at(-1);
    expect(String(emptyMpayEdit?.params?.text)).not.toContain('6037-9911-2233-4455');
    expect(String(emptyMpayEdit?.params?.text)).toContain('250');

    await db.close();
  });
});
