import {
  assembleTelegramPost,
  computeNextPublishTime,
  createApp,
  createConsoleLogger,
  DEFAULT_CONTENT_CONFIG,
  formatHashtags,
  getLocalHourInTimezone,
  type HttpFetch,
  isWithinQuietHours,
  migrate,
  SecretBox,
  TelegramApiError,
} from '@opengenerate/core';
import { describe, expect, it } from 'vitest';
import { SqliteDriver } from '../../node/src/drivers/sqlite.js';

function fakeClock(start: number) {
  let t = start;
  return {
    now: () => t,
    set: (next: number) => {
      t = next;
    },
    advance: (sec: number) => {
      t += sec;
    },
  };
}

describe('Phase 6 Quiet-Hours Scheduler & Telegram HTML Formatter', () => {
  it('computes quiet hours accurately across UTC and half-hour offset Asia/Tehran', () => {
    expect(isWithinQuietHours(23, 23, 7)).toBe(true);
    expect(isWithinQuietHours(3, 23, 7)).toBe(true);
    expect(isWithinQuietHours(7, 23, 7)).toBe(false);
    expect(isWithinQuietHours(14, 13, 16)).toBe(true);
    expect(isWithinQuietHours(16, 13, 16)).toBe(false);

    // 2026-12-29T21:00:00Z = 00:30 local time in Asia/Tehran (UTC+03:30) -> inside 23..7 quiet hours!
    const tehranMidnight30 = Math.floor(Date.parse('2026-12-29T21:00:00Z') / 1000);
    expect(getLocalHourInTimezone(tehranMidnight30, 'Asia/Tehran')).toBe(0);
    const nextAllowed = computeNextPublishTime(tehranMidnight30, 'Asia/Tehran', 23, 7);
    expect(getLocalHourInTimezone(nextAllowed, 'Asia/Tehran')).toBe(7);
    // 07:00 Tehran = 03:30 UTC (6.5 hours after 21:00 UTC = 23,400 seconds)
    expect(nextAllowed).toBe(tehranMidnight30 + 6.5 * 3600);
  });

  it('normalizes Persian & English hashtags, protects broken HTML, and respects Telegram caption limits', () => {
    expect(formatHashtags(['#AI News', 'هوش مصنوعی', 'ai_news', 'x'], 5)).toEqual([
      '#AI_News',
      '#هوش_مصنوعی',
    ]);

    // Broken HTML from AI is safely escaped; auto mode preserves photo and fits caption cleanly <= 1024 chars
    const longBody = `<b>Unclosed bold tag ${'word '.repeat(260)}`;
    const autoRes = assembleTelegramPost({
      title: 'Deep Analysis',
      bodyHtml: longBody,
      hashtags: ['Tech'],
      sourceUrl: 'https://example.com/a',
      language: 'fa',
      config: { ...DEFAULT_CONTENT_CONFIG, signature: '📣 <b>@mychan</b>', mediaMode: 'auto' },
      mediaType: 'photo',
      mediaUrl: 'https://cdn.example.com/a.jpg',
    });
    expect(autoRes.mediaType).toBe('photo');
    expect(autoRes.renderedHtml.length).toBeLessThanOrEqual(1024);
    expect(autoRes.renderedHtml).toContain('منبع');
    expect(autoRes.renderedHtml).toContain('📣 <b>@mychan</b>');

    // photo_only mode keeps photo and trims cleanly <= 1024 chars
    const photoRes = assembleTelegramPost({
      title: 'Photo Post',
      bodyHtml: 'word '.repeat(300),
      hashtags: ['Tech'],
      sourceUrl: 'https://example.com/a',
      language: 'en',
      config: { ...DEFAULT_CONTENT_CONFIG, mediaMode: 'photo_only' },
      mediaType: 'photo',
      mediaUrl: 'https://cdn.example.com/a.jpg',
    });
    expect(photoRes.mediaType).toBe('photo');
    expect(photoRes.renderedHtml.length).toBeLessThanOrEqual(1024);
  });
});

describe('Phase 6 PipelineService: pre-filter, AI rules, review workflow, quiet hours, 429 & uncertain recovery', () => {
  it('runs pre-AI filtering, ad/relevance rejection, review/edit/recover, quiet-hours auto-publish, photo fallback, 429 retry, uncertain recovery & E2E dry-run', async () => {
    const db = new SqliteDriver(':memory:');
    // Start at 2026-12-30T10:00:00Z (daytime UTC, outside 23..7 quiet hours)
    const clock = fakeClock(Math.floor(Date.parse('2026-12-30T10:00:00Z') / 1000));
    await migrate(db, clock.now());

    let aiCallCount = 0;
    let aiScenario: 'good' | 'ad' | 'low_rel' = 'good';
    let tgMode: 'ok' | 'photo400' | 'rate429' | 'timeout' = 'ok';
    const sentTgMessages: Array<{ method: string; chatId: number; text: string }> = [];
    let nextTgMsgId = 9000;

    const mockFetch: HttpFetch = async (url) => {
      if (url === 'https://news.example.com/rss.xml') {
        return {
          status: 200,
          ok: true,
          url,
          headers: { get: () => null },
          text: async () =>
            `<rss version="2.0"><channel><item><guid>e2e-1</guid><title>Live RSS Breakthrough</title><link>https://news.example.com/breakthrough</link><description>Full story about open source AI.</description></item></channel></rss>`,
          json: async () => ({}) as never,
        };
      }
      if (!url.startsWith('https://ai.example.com/')) {
        return {
          status: 404,
          ok: false,
          url,
          headers: { get: () => null },
          text: async () => 'Not Found',
          json: async () => ({}) as never,
        };
      }
      aiCallCount++;
      const payload =
        aiScenario === 'ad'
          ? {
              title: 'Buy Now!',
              body: '50% off miracle tokens.',
              summary: 'Promo spam.',
              category: 'Ads',
              hashtags: ['Promo'],
              relevance_score: 90,
              is_ad: true,
              ad_reason: 'Promotional token sale',
            }
          : aiScenario === 'low_rel'
            ? {
                title: 'Celebrity Gossip',
                body: 'Unrelated gossip story.',
                summary: 'Gossip.',
                category: 'Entertainment',
                hashtags: ['Gossip'],
                relevance_score: 20,
                is_ad: false,
                ad_reason: null,
              }
            : aiCallCount > 3
              ? {
                  title: 'Midnight Infrastructure Release',
                  body: '<b>Update:</b> New distributed storage engine cuts midnight backup windows.',
                  summary: 'Distributed storage backup improvement.',
                  category: 'Infrastructure',
                  hashtags: ['Cloud', 'Storage'],
                  relevance_score: 91,
                  is_ad: false,
                  ad_reason: null,
                }
              : {
                  title: 'AI Breakthrough Summary',
                  body: '<b>Key highlight:</b> Open-source models reached a new efficiency milestone.',
                  summary: 'Open-source AI milestone.',
                  category: 'AI',
                  hashtags: ['AI', 'OpenSource'],
                  relevance_score: 94,
                  is_ad: false,
                  ad_reason: null,
                };

      return {
        status: 200,
        ok: true,
        url,
        headers: { get: () => 'application/json' },
        text: async () =>
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(payload) }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 120, completion_tokens: 60 },
          }),
        json: async () => ({}) as never,
      };
    };

    const app = createApp({
      db,
      api: {
        async call(method, params) {
          const p = (params ?? {}) as Record<string, unknown>;
          if (method === 'getMe') return { id: 999, is_bot: true, first_name: 'OG' } as never;
          if (method === 'getChat') {
            return { id: Number(p.chat_id), type: 'channel', title: 'Tech Wire' } as never;
          }
          if (method === 'getChatMember') {
            if (Number(p.user_id) === 999) {
              return { status: 'administrator', can_post_messages: true } as never;
            }
            return { status: 'creator' } as never;
          }
          if (method === 'sendPhoto') {
            if (tgMode === 'photo400') {
              throw new TelegramApiError(
                'sendPhoto',
                400,
                'Bad Request: failed to get HTTP URL content',
              );
            }
            if (tgMode === 'rate429') {
              throw new TelegramApiError('sendPhoto', 429, 'Too Many Requests', {
                retry_after: 45,
              });
            }
            if (tgMode === 'timeout') {
              throw new Error('ETIMEDOUT socket hang up');
            }
            sentTgMessages.push({
              method: 'sendPhoto',
              chatId: Number(p.chat_id),
              text: String(p.caption ?? ''),
            });
            return { message_id: ++nextTgMsgId } as never;
          }
          if (method === 'sendMessage') {
            if (tgMode === 'rate429') {
              throw new TelegramApiError('sendMessage', 429, 'Too Many Requests', {
                retry_after: 45,
              });
            }
            if (tgMode === 'timeout') {
              throw new Error('ETIMEDOUT socket hang up');
            }
            sentTgMessages.push({
              method: 'sendMessage',
              chatId: Number(p.chat_id),
              text: String(p.text ?? ''),
            });
            return { message_id: ++nextTgMsgId } as never;
          }
          return true as never;
        },
      },
      fetch: mockFetch,
      clock,
      logger: createConsoleLogger('error'),
      secretBox: SecretBox.fromBase64Key(SecretBox.generateKeyBase64()),
      superAdminIds: [1],
    });

    await app.users.upsertFromTelegram({ id: 1, firstName: 'Admin', isBootstrapSuperAdmin: true });
    await app.users.upsertFromTelegram({ id: 10, firstName: 'Owner' });

    // Setup public AI provider + model
    await app.ai.createProvider(1, {
      scope: 'public',
      name: 'Mock OpenAI',
      adapter: 'openai_compat',
      baseUrl: 'https://ai.example.com/v1',
      apiKey: 'sk-test',
      initialModelId: 'gpt-4o-mini',
    });

    // Register channel with blocked keyword, ad filter, min relevance 60, manual mode, signature
    const { channel } = await app.channels.registerChannel(10, -100500600);
    await app.channels.updatePublishingSettings(10, channel.id, {
      language: 'en',
      timezone: 'UTC',
      publishMode: 'manual',
      quietHoursStart: 23,
      quietHoursEnd: 7,
    });
    await app.channels.updateContentConfig(10, channel.id, {
      topics: ['AI', 'Open Source'],
      blockedKeywords: ['casino'],
      adFilterEnabled: true,
      minRelevanceScore: 60,
      signature: '📣 <b>@techwire</b>',
    });

    const src = await app.sources.createSource(10, channel.id, {
      name: 'News RSS',
      kind: 'rss',
      url: 'https://news.example.com/rss.xml',
    });

    // 1. Pre-AI blocked keyword filter -> rejected with ZERO AI calls!
    const blockedItem = (
      await app.contentItems.insertIfNew({
        channelId: channel.id,
        sourceId: src.id,
        externalId: 'b1',
        canonicalUrl: 'https://news.example.com/b1',
        dedupeHash: 'hash_b1',
        contentHash: null,
        title: 'Best Online Casino Bonus',
        bodyText: 'Spin to win.',
        summary: null,
        author: null,
        publishedAt: null,
        media: [],
        tags: [],
      })
    ).item!;
    const blockedRes = await app.pipeline.processItem(blockedItem.id);
    expect(blockedRes.status).toBe('rejected');
    expect(aiCallCount).toBe(0);

    // 2. Ad-detected & low-relevance items are filtered into rejected posts (recoverable)
    const adItem = (
      await app.contentItems.insertIfNew({
        channelId: channel.id,
        sourceId: src.id,
        externalId: 'ad1',
        canonicalUrl: 'https://news.example.com/ad1',
        dedupeHash: 'hash_ad1',
        contentHash: null,
        title: 'Sponsored Coin',
        bodyText: 'Buy now!',
        summary: null,
        author: null,
        publishedAt: null,
        media: [],
        tags: [],
      })
    ).item!;
    aiScenario = 'ad';
    const adRes = await app.pipeline.processItem(adItem.id);
    expect(adRes.status).toBe('rejected');
    expect(adRes.post?.isAd).toBe(true);

    const lowItem = (
      await app.contentItems.insertIfNew({
        channelId: channel.id,
        sourceId: src.id,
        externalId: 'low1',
        canonicalUrl: 'https://news.example.com/low1',
        dedupeHash: 'hash_low1',
        contentHash: null,
        title: 'Gossip',
        bodyText: 'Actor ate lunch.',
        summary: null,
        author: null,
        publishedAt: null,
        media: [],
        tags: [],
      })
    ).item!;
    aiScenario = 'low_rel';
    const lowRes = await app.pipeline.processItem(lowItem.id);
    expect(lowRes.status).toBe('rejected');
    expect(lowRes.post?.relevanceScore).toBe(20);

    // 3. Good item in Manual mode -> pending_review -> Edit -> Delete -> Recover -> Publish with photo400 fallback!
    aiScenario = 'good';
    const goodItem = (
      await app.contentItems.insertIfNew({
        channelId: channel.id,
        sourceId: src.id,
        externalId: 'g1',
        canonicalUrl: 'https://news.example.com/g1',
        dedupeHash: 'hash_g1',
        contentHash: null,
        title: 'Open Source AI Leap',
        bodyText: 'Detailed article body.',
        summary: null,
        author: null,
        publishedAt: null,
        media: [{ type: 'image', url: 'https://cdn.example.com/broken.jpg' }],
        tags: [],
      })
    ).item!;
    const procGood = await app.pipeline.processItem(goodItem.id);
    expect(procGood.status).toBe('pending_review');
    const postId = procGood.post!.id;

    // Edit body, soft-delete, then recover back to pending_review
    const edited = await app.pipeline.editPostBody(
      10,
      postId,
      '<b>Edited:</b> Verified open-source update.',
    );
    expect(edited.renderedHtml).toContain('<b>Edited:</b>');
    expect(edited.renderedHtml).toContain('📣 <b>@techwire</b>');
    await app.pipeline.deletePost(10, postId);
    expect((await app.pipeline.getPostForActor(10, postId)).post.status).toBe('deleted');
    await app.pipeline.recoverPost(10, postId);
    expect((await app.pipeline.getPostForActor(10, postId)).post.status).toBe('pending_review');

    // Publish Now with broken remote image URL (400) -> gracefully falls back to sendMessage!
    tgMode = 'photo400';
    const pub1 = await app.pipeline.approvePost(10, postId, { publishNow: true });
    expect(pub1.status).toBe('published');
    expect(sentTgMessages.at(-1)?.method).toBe('sendMessage');
    expect(
      await app.posts.getByChannelAndTelegramMessageId(
        channel.id,
        (pub1 as { telegramMessageId: number }).telegramMessageId,
      ),
    ).not.toBeNull();

    // 4. Auto-Publish during Quiet Hours (01:00 UTC inside 23..7) -> scheduled for 07:00 UTC, NOT published early!
    await app.channels.updatePublishingSettings(10, channel.id, { publishMode: 'auto' });
    const quietTime = Math.floor(Date.parse('2026-12-31T01:00:00Z') / 1000);
    clock.set(quietTime);
    const autoItem = (
      await app.contentItems.insertIfNew({
        channelId: channel.id,
        sourceId: src.id,
        externalId: 'a1',
        canonicalUrl: 'https://news.example.com/a1',
        dedupeHash: 'hash_a1',
        contentHash: null,
        title: 'Night News',
        bodyText: 'Breaking midnight news.',
        summary: null,
        author: null,
        publishedAt: null,
        media: [],
        tags: [],
      })
    ).item!;
    const procAuto = await app.pipeline.processItem(autoItem.id);
    expect(procAuto.status).toBe('scheduled');
    const autoPostId = procAuto.post!.id;
    expect(getLocalHourInTimezone(procAuto.post!.scheduledFor!, 'UTC')).toBe(7);

    // Attempting background publish during quiet hours reschedules cleanly without posting!
    const earlyAttempt = await app.pipeline.publishPost(autoPostId);
    expect(earlyAttempt.status).toBe('rescheduled');
    expect(earlyAttempt.reason).toBe('quiet_hours');

    // Advance to 07:05 UTC -> simulate 429 Too Many Requests -> reschedules +47s cleanly!
    clock.set(Math.floor(Date.parse('2026-12-31T07:05:00Z') / 1000));
    tgMode = 'rate429';
    const rateRes = await app.pipeline.publishPost(autoPostId);
    expect(rateRes.status).toBe('rescheduled');
    expect(rateRes.reason).toBe('telegram_rate_limit');
    expect(rateRes.scheduledFor).toBe(clock.now() + 47);

    // 5. Simulate ambiguous network timeout -> marks `uncertain` (NEVER auto-retries!) -> manual retry succeeds!
    clock.advance(50);
    tgMode = 'timeout';
    const uncRes = await app.pipeline.publishPost(autoPostId);
    expect(uncRes.status).toBe('uncertain');
    // Background worker MUST refuse to auto-retry an `uncertain` post
    const bgSkip = await app.pipeline.publishPost(autoPostId);
    expect(bgSkip.status).toBe('skipped');

    // Operator checks channel, confirms it wasn't sent, and explicitly invokes retryPost
    tgMode = 'ok';
    const recoveredPub = await app.pipeline.retryPost(10, autoPostId);
    expect(recoveredPub.status).toBe('published');

    // 6. End-to-End Dry-Run Test (Source + AI + Format) publishes ZERO messages!
    const sentCountBefore = sentTgMessages.length;
    const e2e = await app.pipeline.runEndToEndTest(10, channel.id);
    expect(e2e.wouldPublish).toBe(true);
    expect(e2e.sourceName).toBe('News RSS');
    expect(e2e.renderedHtml).toContain('📣 <b>@techwire</b>');
    expect(sentTgMessages).toHaveLength(sentCountBefore);

    await db.close();
  });
});
