import type { Message, Update } from '@grammyjs/types';
import {
  assembleTelegramPost,
  buildProcessingPrompt,
  createApp,
  createConsoleLogger,
  extractMediaFromHtml,
  type HttpFetch,
  isDuplicateStory,
  isUsableMediaUrl,
  migrate,
  normalizeAiTelegramHtml,
  redact,
  SecretBox,
  selectPostMedia,
  selectPostMediaCandidates,
  stripPromotionalAndSeoFluff,
  TelegramApiError,
} from '@opengenerate/core';
import { describe, expect, it } from 'vitest';
import { SqliteDriver } from '../../node/src/drivers/sqlite.js';

function fakeClock(start = 1_760_000_000) {
  let t = start;
  return {
    now: () => t,
    advance: (s: number) => {
      t += s;
    },
  };
}

function makeFakeJpeg(size = 2048): Uint8Array {
  const buf = new Uint8Array(size);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xe0;
  return buf;
}

describe('OpenGenerate Product Quality & Bug Fixes (All 8 Areas)', () => {
  it('1. detects cross-source semantic duplicates with different headlines/URLs while allowing real updates', () => {
    const storyA = {
      title: 'قیمت بیت‌کوین برای نخستین بار از مرز ۱۰۰ هزار دلار عبور کرد',
      bodyText:
        'ارزش بیت‌کوین در معاملات امروز با رشد تقاضای صندوق‌های ETF به بالای ۱۰۰ هزار دلار رسید و رکورد تازه‌ای ثبت کرد.',
      canonicalUrl: 'https://source-a.example/btc-100k',
    };
    const storyB = {
      title: 'بیت‌کوین از مرز 100 هزار دلار عبور کرد؛ ثبت رکورد تاریخی در بازار رمزارز',
      bodyText:
        'در پی افزایش ورود سرمایه به صندوق‌های ETF، قیمت بیت‌کوین امروز به بالای 100 هزار دلار رسید و رکورد تاریخی زد.',
      canonicalUrl: 'https://source-b.example/crypto/bitcoin-record',
    };
    const unrelated = {
      title: 'معرفی نسل جدید پردازنده‌های هوش مصنوعی برای دیتاسنترها',
      bodyText:
        'تراشه‌های تازه با مصرف انرژی کمتر و پهنای باند حافظه بالاتر برای آموزش مدل‌های زبانی معرفی شدند.',
      canonicalUrl: 'https://source-c.example/ai-chip',
    };
    const genuineUpdate = {
      title: 'تکمیلی: سقوط ناگهانی بیت‌کوین به 88 هزار دلار پس از نشست فدرال رزرو',
      bodyText:
        'ساعاتی پس از اعلام نرخ بهره توسط فدرال رزرو، فشار فروش افزایش یافت و قیمت به ۸۸ هزار دلار کاهش پیدا کرد.',
      canonicalUrl: 'https://source-a.example/btc-drop-88k',
    };

    expect(isDuplicateStory(storyB, storyA).duplicate).toBe(true);
    expect(isDuplicateStory(unrelated, storyA).duplicate).toBe(false);
    expect(isDuplicateStory(genuineUpdate, storyA).duplicate).toBe(false);
  });

  it('2. strips promotional CTA lines & SEO keyword dumps while preserving valid Telegram HTML and distinct prompts', () => {
    const dirty = [
      '<b>رشد چشمگیر مدل‌های متن‌باز</b>',
      '',
      'پژوهشگران نسخه جدیدی از مدل‌های زبانی متن‌باز را منتشر کردند که مصرف حافظه را به نصف کاهش می‌دهد.',
      '',
      'تحلیل کامل و جزئیات هر حادثه در گزارش جامع ما 👇',
      'کلمات کلیدی: هوش مصنوعی، مدل زبانی، متن باز، فناوری',
    ].join('\n');

    const cleaned = stripPromotionalAndSeoFluff(normalizeAiTelegramHtml(dirty));
    expect(cleaned).toContain('پژوهشگران نسخه جدیدی');
    expect(cleaned).not.toContain('تحلیل کامل و جزئیات');
    expect(cleaned).not.toContain('کلمات کلیدی');

    const prompt = buildProcessingPrompt(
      {
        id: 1,
        telegramChatId: -1001,
        ownerUserId: 1,
        title: 'کانال فناوری',
        username: 'techfa',
        linkedChatId: null,
        status: 'active',
        botCanPost: true,
        botCanEdit: true,
        botCanDelete: true,
        permissionError: null,
        permissionsCheckedAt: null,
        language: 'fa',
        timezone: 'Asia/Tehran',
        publishMode: 'auto',
        quietHoursStart: null,
        quietHoursEnd: null,
        contentConfig: {
          topics: ['هوش مصنوعی'],
          style: 'news',
          customStyle: null,
          signature: null,
          aiPrompt: null,
          adFilterEnabled: true,
          minRelevanceScore: 60,
          maxWords: 250,
          hashtagsEnabled: true,
          maxHashtags: 3,
          includeSourceLink: false,
          mediaMode: 'auto',
          blockedKeywords: [],
          qaEnabled: false,
          qaTriggerMode: 'reply',
          qaCooldownSec: 30,
          qaMaxAnswerWords: 150,
          qaOnlyTrackedPosts: false,
          qaSystemPrompt: null,
          preferredModelId: null,
          preferPrivateAi: true,
          continueReadingEnabled: true,
        },
        createdAt: 1,
        updatedAt: 1,
      },
      {
        title: 'Test',
        bodyText: 'Body',
        summary: null,
        canonicalUrl: null,
        author: null,
        tags: [],
      },
      { recentTitles: ['خبر قبلی درباره بیت‌کوین'] },
    );
    expect(prompt.systemPrompt).toContain('PERSIAN WRITING EXCELLENCE');
    expect(prompt.systemPrompt).toContain('خبر قبلی درباره بیت‌کوین');
    expect(prompt.systemPrompt).toContain('is_duplicate');
    expect(prompt.systemPrompt).toContain('NEVER write promotional/clickbait');

    const assembled = assembleTelegramPost({
      title: 'تیتر خبر',
      bodyHtml: dirty,
      hashtags: ['فناوری'],
      sourceUrl: 'https://example.com/1',
      language: 'fa',
      config: {
        topics: [],
        style: 'news',
        customStyle: null,
        signature: null,
        aiPrompt: null,
        adFilterEnabled: true,
        minRelevanceScore: 60,
        maxWords: 250,
        hashtagsEnabled: true,
        maxHashtags: 3,
        includeSourceLink: false,
        mediaMode: 'auto',
        blockedKeywords: [],
        qaEnabled: false,
        qaTriggerMode: 'reply',
        qaCooldownSec: 30,
        qaMaxAnswerWords: 150,
        qaOnlyTrackedPosts: false,
        qaSystemPrompt: null,
        preferredModelId: null,
        preferPrivateAi: true,
        continueReadingEnabled: true,
      },
      mediaType: 'photo',
      mediaUrl: 'https://cdn.example.com/hero.jpg',
      continueReadingUrl: 'https://t.me/opengenerate_bot?start=art_abc',
    });
    expect(assembled.renderedHtml).toContain('بیشتر…');
    expect(assembled.renderedHtml).not.toContain('گزارش جامع ما');
    expect(assembled.renderedHtml).not.toContain('کلمات کلیدی');
  });

  it('3. filters junk/logo/SVG/duplicate-banner media, prefers direct videos in auto mode, and falls back to binary UploadFile on HTTP 400', async () => {
    expect(isUsableMediaUrl('https://site.com/logo.png', 'image')).toBe(false);
    expect(isUsableMediaUrl('https://site.com/icon.svg', 'image')).toBe(false);
    expect(isUsableMediaUrl('https://site.com/favicon.ico', 'image')).toBe(false);
    expect(isUsableMediaUrl('https://site.com/thumb.jpg?w=32', 'image')).toBe(false);
    expect(isUsableMediaUrl('https://site.com/article-hero.jpg', 'image')).toBe(true);
    expect(isUsableMediaUrl('https://youtube.com/watch?v=123', 'video')).toBe(false);
    expect(isUsableMediaUrl('https://cdn.site.com/clip.mp4', 'video')).toBe(true);

    const htmlMedia = extractMediaFromHtml(
      `
        <img src="/assets/site-logo.png" width="240" height="60" alt="logo" />
        <img src="/tiny.png" width="32" height="32" />
        <img src="/hero-small.jpg" srcset="/hero-small.jpg 400w, /hero-large.jpg 1200w" width="800" />
        <video><source src="/news-clip.mp4" type="video/mp4" /></video>
      `,
      'https://news.example.com/post/1',
    );
    expect(htmlMedia.map((m) => m.url)).toEqual([
      'https://news.example.com/news-clip.mp4',
      'https://news.example.com/hero-large.jpg',
    ]);

    // Auto mode prefers explicit direct video; recentMediaUrls skips already-used generic banner
    const recentBanners = new Set(['https://news.example.com/default-banner.jpg']);
    const picked = selectPostMedia(
      [
        { type: 'image', url: 'https://news.example.com/default-banner.jpg' },
        { type: 'image', url: 'https://news.example.com/unique-photo.jpg' },
        { type: 'video', url: 'https://news.example.com/news-clip.mp4' },
      ],
      'auto',
      recentBanners,
    );
    expect(picked).toEqual({
      mediaType: 'video',
      mediaUrl: 'https://news.example.com/news-clip.mp4',
    });

    const photoOnly = selectPostMediaCandidates(
      [
        { type: 'image', url: 'https://news.example.com/default-banner.jpg' },
        { type: 'image', url: 'https://news.example.com/unique-photo.jpg' },
      ],
      'photo_only',
      recentBanners,
    );
    expect(photoOnly).toEqual([
      { mediaType: 'photo', mediaUrl: 'https://news.example.com/unique-photo.jpg' },
    ]);

    // End-to-end binary upload fallback when Telegram sendPhoto rejects remote URL with HTTP 400
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());

    const photoCalls: Array<{ isUpload: boolean }> = [];
    const jpegBytes = makeFakeJpeg(4096);
    const mockFetch: HttpFetch = async (url) => {
      if (url.endsWith('.jpg')) {
        return {
          status: 200,
          ok: true,
          url,
          headers: { get: (n) => (n.toLowerCase() === 'content-type' ? 'image/jpeg' : null) },
          text: async () => '',
          json: async () => ({}) as never,
          bytes: async () => jpegBytes,
        };
      }
      if (url.includes('/article-no-rss-img')) {
        return {
          status: 200,
          ok: true,
          url,
          headers: { get: (n) => (n.toLowerCase() === 'content-type' ? 'text/html' : null) },
          text: async () =>
            '<html><head><meta property="og:image" content="https://cdn.example.com/protected-hero.jpg"></head><body><article>Full text</article></body></html>',
          json: async () => ({}) as never,
        };
      }
      return {
        status: 200,
        ok: true,
        url,
        headers: { get: () => 'application/json' },
        text: async () =>
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    title: 'خبر مهم با تصویر محافظت‌شده',
                    body: 'متن کوتاه و کامل خبر درباره فناوری تازه که با تصویر منتشر می‌شود.',
                    deep_article:
                      '<b>📌 تصویر کلی</b>\n\nجزئیات کامل‌تر و تحلیلی این خبر در نسخه ربات ارائه شده است.',
                    summary: 'خلاصه خبر',
                    category: 'فناوری',
                    hashtags: ['فناوری'],
                    relevance_score: 90,
                    is_ad: false,
                    ad_reason: null,
                    is_duplicate: false,
                  }),
                },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 100, completion_tokens: 80 },
          }),
        json: async () => ({}) as never,
      };
    };

    const app = createApp({
      db,
      clock,
      fetch: mockFetch,
      logger: createConsoleLogger('error'),
      secretBox: SecretBox.fromBase64Key(SecretBox.generateKeyBase64()),
      superAdminIds: [1],
      api: {
        call: async (method: string, params?: Record<string, unknown>) => {
          if (method === 'getMe')
            return { id: 999, is_bot: true, first_name: 'OG', username: 'og_bot' };
          if (method === 'getChat') return { id: -10050, type: 'channel', title: 'Media Channel' };
          if (method === 'getChatMember') {
            return Number(params?.user_id) === 999
              ? { status: 'administrator', can_post_messages: true }
              : { status: 'creator' };
          }
          if (method === 'sendPhoto') {
            const isUpload =
              typeof params?.photo === 'object' &&
              params.photo !== null &&
              (params.photo as { kind?: unknown }).kind === 'upload';
            photoCalls.push({ isUpload });
            if (!isUpload) {
              // Simulate hotlink-protected site where Telegram URL fetch fails with 400
              throw new TelegramApiError(
                'sendPhoto',
                400,
                'Bad Request: failed to get HTTP URL content',
              );
            }
            return { message_id: 777, chat: { id: -10050, type: 'channel' } };
          }
          return { message_id: 778 };
        },
      } as never,
    });

    await app.users.upsertFromTelegram({ id: 1, firstName: 'Admin', isBootstrapSuperAdmin: true });
    await app.plans.ensureDefaultPlans();
    const pro = (await app.plans.listPublicPlans()).find((p) => p.slug === 'pro')!;
    await app.plans.activatePlanForUser(1, pro.id);
    const prov = await app.ai.createProvider(1, {
      scope: 'public',
      name: 'GW',
      adapter: 'openai_compat',
      baseUrl: 'https://ai.example.com/v1',
      apiKey: 'sk-test',
    });
    await app.ai.addModel(1, prov.id, { modelId: 'gpt-4o-mini', role: 'default' });
    const { channel } = await app.channels.registerChannel(1, -10050);
    const src = await app.sources.createSource(1, channel.id, {
      kind: 'rss',
      url: 'https://news.example.com/feed.xml',
    });
    // Item discovered with NO media from RSS -> on-demand enrichment discovers og:image!
    const ins = await app.contentItems.insertIfNew({
      channelId: channel.id,
      sourceId: src.id,
      externalId: 'media-1',
      canonicalUrl: 'https://news.example.com/article-no-rss-img',
      dedupeHash: 'dh-media-1',
      contentHash: null,
      title: 'Hotlink Protected Photo Article',
      bodyText: 'Detailed article body text about new chip technology.',
      summary: null,
      author: null,
      publishedAt: clock.now(),
      media: [],
      tags: [],
    });

    const proc = await app.pipeline.processItem(ins.item!.id, { manual: true, actorId: 1 });
    expect(proc.post?.mediaType).toBe('photo');
    expect(proc.post?.mediaUrl).toBe('https://cdn.example.com/protected-hero.jpg');

    const pub = await app.pipeline.publishPost(proc.post!.id, { manual: true, actorId: 1 });
    expect(pub.status).toBe('published');
    // 1st attempt: URL failed 400 -> 2nd attempt: downloaded & uploaded binary UploadFile succeeded!
    expect(photoCalls).toEqual([{ isUpload: false }, { isUpload: true }]);

    await db.close();
  });

  it('4. enforces strict group Q&A policy (reply to bot OR OpenGenerate mention ONLY) and auto-syncs linked discussion group without manual re-verify', async () => {
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());

    // Simulate Telegram: initially NO linked group when channel is registered, then user links group later!
    let liveLinkedChatId: number | null = null;
    let botInGroup = true;
    const groupReplies: Array<{ chatId: number; replyTo?: number; text: string }> = [];
    const callbackToasts: string[] = [];

    const mockFetch: HttpFetch = async (url) => ({
      status: 200,
      ok: true,
      url,
      headers: { get: () => 'application/json' },
      text: async () =>
        JSON.stringify({
          choices: [
            {
              message: { content: '<b>پاسخ:</b> توضیح دقیق و شفاف درباره سوال شما.' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 40, completion_tokens: 20 },
        }),
      json: async () => ({}) as never,
    });

    const app = createApp({
      db,
      clock,
      fetch: mockFetch,
      logger: createConsoleLogger('error'),
      secretBox: SecretBox.fromBase64Key(SecretBox.generateKeyBase64()),
      superAdminIds: [1],
      api: {
        call: async (method: string, params?: Record<string, unknown>) => {
          if (method === 'getMe') {
            return {
              id: 999,
              is_bot: true,
              first_name: 'OpenGenerate',
              username: 'opengenerate_bot',
            };
          }
          if (method === 'getChat') {
            if (Number(params?.chat_id) === -100300) {
              return {
                id: -100300,
                type: 'channel',
                title: 'کانال تست',
                ...(liveLinkedChatId ? { linked_chat_id: liveLinkedChatId } : {}),
              };
            }
            return { id: -100400, type: 'supergroup', title: 'گروه گفتگوی کانال' };
          }
          if (method === 'getChatMember') {
            if (Number(params?.chat_id) === -100400 && Number(params?.user_id) === 999) {
              return botInGroup ? { status: 'administrator' } : { status: 'left' };
            }
            return Number(params?.user_id) === 999
              ? { status: 'administrator', can_post_messages: true }
              : { status: 'creator' };
          }
          if (method === 'sendMessage') {
            if (Number(params?.chat_id) === -100400) {
              const rp = params?.reply_parameters as { message_id?: number } | undefined;
              groupReplies.push({
                chatId: -100400,
                replyTo: rp?.message_id,
                text: String(params?.text ?? ''),
              });
              return { message_id: 6000 + groupReplies.length };
            }
            return { message_id: 500 };
          }
          if (method === 'answerCallbackQuery') {
            if (params?.text) callbackToasts.push(String(params.text));
            return true;
          }
          return true;
        },
      } as never,
    });

    await app.users.upsertFromTelegram({ id: 1, firstName: 'Root', isBootstrapSuperAdmin: true });
    await app.users.setLocale(1, 'fa');
    await app.users.upsertFromTelegram({ id: 50, firstName: 'Ali' });
    await app.users.setLocale(50, 'fa');
    await app.plans.ensureDefaultPlans();
    const pro = (await app.plans.listPublicPlans()).find((p) => p.slug === 'pro')!;
    await app.plans.activatePlanForUser(50, pro.id);
    const prov = await app.ai.createProvider(1, {
      scope: 'public',
      name: 'GW',
      adapter: 'openai_compat',
      baseUrl: 'https://ai.example.com/v1',
      apiKey: 'sk-test',
    });
    await app.ai.addModel(1, prov.id, { modelId: 'qa-model', role: 'qa' });

    // Register channel BEFORE linking discussion group (linkedChatId is null in DB!)
    const { channel } = await app.channels.registerChannel(50, -100300);
    expect(channel.linkedChatId).toBeNull();

    // User links discussion group in Telegram (NEVER runs manual "Verify Channel Permissions"!)
    liveLinkedChatId = -100400;
    botInGroup = false;
    // If bot is not yet in group -> clear Persian guidance
    await app.handleUpdate({
      update_id: 10,
      callback_query: {
        id: 'cb_1',
        from: { id: 50, is_bot: false, first_name: 'Ali' },
        chat_instance: 'ci',
        data: `qa:tog:${channel.id}`,
        message: {
          message_id: 500,
          date: clock.now(),
          chat: { id: 50, type: 'private', first_name: 'Ali' },
        },
      },
    });
    expect(callbackToasts.at(-1)).toContain('عضو گروه نیست');

    // User adds bot to group -> taps "Enable Q&A" -> auto-syncs linkedChatId and enables in ONE tap!
    botInGroup = true;
    await app.handleUpdate({
      update_id: 11,
      callback_query: {
        id: 'cb_2',
        from: { id: 50, is_bot: false, first_name: 'Ali' },
        chat_instance: 'ci',
        data: `qa:tog:${channel.id}`,
        message: {
          message_id: 500,
          date: clock.now(),
          chat: { id: 50, type: 'private', first_name: 'Ali' },
        },
      },
    });
    const updatedCh = await app.channels.getChannelForActor(50, channel.id);
    expect(updatedCh.linkedChatId).toBe(-100400);
    expect(updatedCh.contentConfig.qaEnabled).toBe(true);

    // Ordinary group message (no mention, no reply to bot) -> IGNORED
    const ordinary = await app.qa.handleGroupMessage({
      message_id: 101,
      date: clock.now(),
      chat: { id: -100400, type: 'supergroup', title: 'گروه گفتگوی کانال' },
      from: { id: 701, is_bot: false, first_name: 'Reza' },
      text: 'سلام بچه‌ها حالتون چطوره؟',
    } as Message);
    expect(ordinary.status).toBe('ignored');

    // Standalone message mentioning OpenGenerate (with update_id: 0 as in tgcloud!) -> QUEUED & REPLIED
    await app.handleUpdate({
      update_id: 0,
      message: {
        message_id: 102,
        date: clock.now(),
        chat: { id: -100400, type: 'supergroup', title: 'گروه گفتگوی کانال' },
        from: { id: 701, is_bot: false, first_name: 'Reza' },
        text: 'OpenGenerate درباره موضوع کانال توضیح بده',
      } as Update['message'],
    });
    await app.tickJobs({ batchSize: 10 });
    expect(groupReplies).toHaveLength(1);
    expect(groupReplies[0]).toMatchObject({ chatId: -100400, replyTo: 102 });

    // Second update ALSO with update_id: 0 replying directly to bot's reply (6001) WITHOUT mention -> ALSO ANSWERED!
    clock.advance(40);
    await app.handleUpdate({
      update_id: 0,
      message: {
        message_id: 103,
        date: clock.now(),
        chat: { id: -100400, type: 'supergroup', title: 'گروه گفتگوی کانال' },
        from: { id: 701, is_bot: false, first_name: 'Reza' },
        text: 'مثال بیشتری هم می‌زنی؟',
        reply_to_message: {
          message_id: 6001,
          date: clock.now(),
          chat: { id: -100400, type: 'supergroup', title: 'گروه گفتگوی کانال' },
          from: { id: 999, is_bot: true, first_name: 'OpenGenerate' },
          text: groupReplies[0]!.text,
        },
      } as Update['message'],
    });
    await app.tickJobs({ batchSize: 10 });
    expect(groupReplies).toHaveLength(2);
    expect(groupReplies[1]).toMatchObject({ chatId: -100400, replyTo: 103 });

    await db.close();
  });

  it('5. supports standard base64/hex/rotated ENCRYPTION_KEY, localizes encryption errors in Persian, and redacts secrets', async () => {
    // Standard base64 key containing BOTH '+' and '/' (typical `openssl rand -base64 32` output)
    const rawBytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) rawBytes[i] = 250 - i;
    const stdB64 = Buffer.from(rawBytes).toString('base64');
    expect(stdB64).toMatch(/[+/]/);
    const boxStd = SecretBox.fromConfigString(stdB64);
    const ct1 = await boxStd.encrypt('sk-live-secret-1234567890abcdef', 'ai:public');
    expect(await boxStd.decrypt(ct1, 'ai:public')).toBe('sk-live-secret-1234567890abcdef');

    // 64-char hex key + versioned key rotation (v2 active, v1 still decryptable!)
    const hexV2 = '0123456789abcdef'.repeat(4);
    const rotated = SecretBox.fromConfigString(`v2:${hexV2},v1:${stdB64}`);
    expect(await rotated.decrypt(ct1, 'ai:public')).toBe('sk-live-secret-1234567890abcdef');
    const ct2 = await rotated.encrypt('sk-rotated-key', 'ai:public');
    expect(ct2.startsWith('v2:')).toBe(true);
    expect(await rotated.decrypt(ct2, 'ai:public')).toBe('sk-rotated-key');

    // Log redaction never leaks encryption keys, API keys, or Bearer headers
    const redacted = redact({
      encryptionKey: stdB64,
      msg: 'Failed with Bearer mySecretToken123456 and sk-abc123456789012345678',
    }) as Record<string, string>;
    expect(redacted.encryptionKey).toBe('[REDACTED]');
    expect(redacted.msg).not.toContain('mySecretToken123456');
    expect(redacted.msg).not.toContain('sk-abc123456789012345678');

    // Missing ENCRYPTION_KEY shows Persian sysadmin guidance to super_admin & Persian calm notice to regular user
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());
    const sentTexts: string[] = [];
    const app = createApp({
      db,
      clock,
      fetch: async () => {
        throw new Error('unexpected fetch');
      },
      logger: createConsoleLogger('error'),
      secretBox: undefined, // intentionally missing!
      superAdminIds: [1],
      api: {
        call: async (method: string, params?: Record<string, unknown>) => {
          if (method === 'sendMessage' || method === 'editMessageText') {
            sentTexts.push(String(params?.text ?? ''));
            return { message_id: 100 + sentTexts.length };
          }
          return true;
        },
      } as never,
    });
    await app.users.upsertFromTelegram({ id: 1, firstName: 'Admin', isBootstrapSuperAdmin: true });
    await app.users.setLocale(1, 'fa');

    // Admin tries adding public AI provider via dialog without ENCRYPTION_KEY
    await app.handleUpdate({
      update_id: 1,
      callback_query: {
        id: 'c1',
        from: { id: 1, is_bot: false, first_name: 'Admin' },
        chat_instance: 'ci',
        data: 'ai:a:p',
        message: {
          message_id: 1,
          date: clock.now(),
          chat: { id: 1, type: 'private', first_name: 'Admin' },
        },
      },
    });
    await app.handleUpdate({
      update_id: 2,
      message: {
        message_id: 2,
        date: clock.now(),
        chat: { id: 1, type: 'private', first_name: 'Admin' },
        from: { id: 1, is_bot: false, first_name: 'Admin' },
        text: 'https://api.openai.com/v1',
      },
    });
    await app.handleUpdate({
      update_id: 3,
      message: {
        message_id: 3,
        date: clock.now(),
        chat: { id: 1, type: 'private', first_name: 'Admin' },
        from: { id: 1, is_bot: false, first_name: 'Admin' },
        text: 'sk-test-secret-1234567890abcdef',
      },
    });
    const lastAdminMsg = sentTexts.at(-1) ?? '';
    expect(lastAdminMsg).toContain('ENCRYPTION_KEY');
    expect(lastAdminMsg).toContain('pnpm keygen');
    expect(lastAdminMsg).toContain('کلید رمزگذاری');
    expect(lastAdminMsg).not.toContain('sk-test-secret-1234567890abcdef');

    await db.close();
  });
});
