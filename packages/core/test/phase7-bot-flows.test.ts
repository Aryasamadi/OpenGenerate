import type { Update } from '@grammyjs/types';
import {
  createApp,
  createConsoleLogger,
  type HttpFetch,
  migrate,
  SecretBox,
} from '@opengenerate/core';
import { describe, expect, it } from 'vitest';
import { SqliteDriver } from '../../node/src/drivers/sqlite.js';

function fakeClock(start = 1_750_000_000) {
  let t = start;
  return {
    now: () => t,
    advance: (sec: number) => {
      t += sec;
    },
  };
}

describe('Phase 7 Bot Flows: Discussion Q&A Hub, Settings, Group Check, Dry-Run, Live Group Reply & History', () => {
  it('configures Discussion Q&A edit-in-place, tests dry-run, handles live group update & renders Q&A history', async () => {
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());

    let nextMsgId = 500;
    const sent: Array<{ method: string; chatId?: number; text?: string; callbackToast?: string }> =
      [];

    const mockFetch: HttpFetch = async () => ({
      status: 200,
      ok: true,
      url: 'https://qa-bot.example.com/v1/chat/completions',
      headers: { get: () => 'application/json' },
      text: async () =>
        JSON.stringify({
          choices: [
            {
              message: { content: '<b>پاسخ هوشمند:</b> این نسخه از بکاپ زنده پشتیبانی می‌کند.' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 90, completion_tokens: 25 },
        }),
      json: async () => ({}) as never,
    });

    const app = createApp({
      db,
      clock,
      logger: createConsoleLogger('error'),
      fetch: mockFetch,
      secretBox: SecretBox.fromBase64Key(Buffer.alloc(32, 4).toString('base64')),
      superAdminIds: [1],
      api: {
        call: async (method: string, params?: Record<string, unknown>) => {
          if (method === 'getMe') {
            return { id: 999, is_bot: true, first_name: 'OG', username: 'og_qa_bot' };
          }
          if (method === 'getChat') {
            if (Number(params?.chat_id) === -100444) {
              return {
                id: -100444,
                type: 'channel',
                title: 'AI News FA',
                username: 'ainewsfa',
                linked_chat_id: -100888,
              };
            }
            return { id: -100888, type: 'supergroup', title: 'AI News Discussion' };
          }
          if (method === 'getChatMember') {
            if (Number(params?.user_id) === 999) {
              return { status: 'administrator', can_post_messages: true };
            }
            return { status: 'creator' };
          }
          if (method === 'sendMessage' || method === 'editMessageText') {
            sent.push({
              method,
              chatId: Number(params?.chat_id),
              text: String(params?.text ?? ''),
            });
            return {
              message_id: method === 'sendMessage' ? nextMsgId++ : Number(params?.message_id),
            };
          }
          if (method === 'answerCallbackQuery') {
            sent.push({ method, callbackToast: params?.text ? String(params.text) : undefined });
            return true;
          }
          return true;
        },
      } as never,
    });

    // Seed admin + channel owner on Pro plan + public AI model + registered channel + published post
    await app.users.upsertFromTelegram({ id: 1, firstName: 'Root', isBootstrapSuperAdmin: true });
    await app.users.setLocale(1, 'en');
    await app.users.upsertFromTelegram({ id: 20, firstName: 'Arya' });
    await app.users.setLocale(20, 'fa');
    await app.plans.ensureDefaultPlans();
    const proPlan = (await app.plans.listPublicPlans()).find((p) => p.slug === 'pro')!;
    await app.plans.activatePlanForUser(20, proPlan.id);

    const prov = await app.ai.createProvider(1, {
      scope: 'public',
      name: 'QA Gateway',
      adapter: 'openai_compat',
      baseUrl: 'https://qa-bot.example.com/v1',
      apiKey: 'sk-key',
    });
    await app.ai.addModel(1, prov.id, { modelId: 'qa-fast', role: 'qa' });

    const { channel } = await app.channels.registerChannel(20, -100444);
    const src = await app.sources.createSource(20, channel.id, {
      name: 'Blog',
      kind: 'rss',
      url: 'https://blog.example.com/rss',
    });
    const insItem = await app.contentItems.insertIfNew({
      channelId: channel.id,
      sourceId: src.id,
      externalId: null,
      dedupeHash: 'bf-qa-1',
      contentHash: 'bf-qa-c1',
      canonicalUrl: 'https://blog.example.com/p1',
      title: 'معرفی بکاپ زنده',
      bodyText: 'نسخه جدید شامل بکاپ زنده بدون توقف سرویس است.',
      summary: null,
      author: null,
      publishedAt: clock.now(),
      media: [],
      tags: [],
    });
    const item = insItem.item!;
    const post = await app.posts.createIfAbsent({
      channelId: channel.id,
      contentItemId: item.id,
      status: 'scheduled',
      title: 'معرفی بکاپ زنده',
      bodyHtml: 'بکاپ زنده اضافه شد.',
      summary: 'بکاپ زنده',
      category: 'Tech',
      hashtags: ['#Tech'],
      relevanceScore: 92,
      isAd: false,
      adReason: null,
      mediaType: null,
      mediaUrl: null,
      sourceUrl: item.canonicalUrl,
      renderedHtml: '<b>معرفی بکاپ زنده</b>\n\nبکاپ زنده اضافه شد.',
      scheduledFor: clock.now(),
      aiProviderId: prov.id,
      aiModelId: 'qa-fast',
    });
    await app.posts.markPublished(post.post.id, 301);

    let updId = 1;
    const cb = async (data: string) => {
      const upd: Update = {
        update_id: updId++,
        callback_query: {
          id: `cb_${updId}`,
          from: { id: 20, is_bot: false, first_name: 'Arya' },
          chat_instance: 'ci',
          data,
          message: {
            message_id: 500,
            date: clock.now(),
            chat: { id: 20, type: 'private', first_name: 'Arya' },
          },
        },
      };
      await app.handleUpdate(upd);
    };
    const msg = async (text: string) => {
      const upd: Update = {
        update_id: updId++,
        message: {
          message_id: 600 + updId,
          date: clock.now(),
          chat: { id: 20, type: 'private', first_name: 'Arya' },
          from: { id: 20, is_bot: false, first_name: 'Arya' },
          text,
        },
      };
      await app.handleUpdate(upd);
    };

    // 1. Open Channel Detail -> open Discussion Q&A Hub (Persian UI)
    await cb(`qa:v:${channel.id}`);
    expect(sent.at(-1)?.text).toContain('پرسش‌وپاسخ هوشمند گروه بحث');

    // 2. Enable Q&A, check group access, cycle mode/cooldown/maxWords/scope
    await cb(`qa:tog:${channel.id}`);
    expect((await app.channels.getChannelForActor(20, channel.id)).contentConfig.qaEnabled).toBe(
      true,
    );

    await cb(`qa:chk:${channel.id}`);
    expect(sent.at(-1)?.text).toContain('دسترسی گروه بحث تایید شد');

    await cb(`qa:md:${channel.id}`);
    await cb(`qa:cd:${channel.id}`);
    await cb(`qa:mw:${channel.id}`);
    await cb(`qa:sc:${channel.id}`);
    const chCfg = (await app.channels.getChannelForActor(20, channel.id)).contentConfig;
    expect(chCfg.qaTriggerMode).toBe('mention');
    expect(chCfg.qaCooldownSec).toBe(60);
    expect(chCfg.qaMaxAnswerWords).toBe(250);
    expect(chCfg.qaOnlyTrackedPosts).toBe(true);

    // 3. Set custom Q&A instructions via dialog
    await cb(`qa:pr:${channel.id}`);
    await msg('پاسخ‌ها کوتاه و مستند باشند.');
    expect(
      (await app.channels.getChannelForActor(20, channel.id)).contentConfig.qaSystemPrompt,
    ).toBe('پاسخ‌ها کوتاه و مستند باشند.');

    // 4. Dry-Run Q&A test via dialog (no message sent to group -100888!)
    await cb(`qa:tst:${channel.id}`);
    await msg('آیا بکاپ زنده بدون قطعی است؟');
    expect(sent.at(-1)?.text).toContain('پیش‌نمایش تست Q&amp;A');
    expect(sent.at(-1)?.text).toContain('پاسخ هوشمند');
    expect(sent.some((m) => m.chatId === -100888)).toBe(false);

    // 5. Real Telegram Update from linked discussion group (-100888) addressing OpenGenerate
    await app.handleUpdate({
      update_id: updId++,
      message: {
        message_id: 9002,
        date: clock.now(),
        chat: { id: -100888, type: 'supergroup', title: 'AI News Discussion' },
        from: { id: 7771, is_bot: false, first_name: 'Kian', username: 'kian_dev' },
        text: 'OpenGenerate این ویژگی بکاپ زنده چطور کار میکنه؟',
        reply_to_message: {
          message_id: 9001,
          date: clock.now(),
          chat: { id: -100888, type: 'supergroup', title: 'AI News Discussion' },
          is_automatic_forward: true,
          forward_origin: {
            type: 'channel',
            date: clock.now(),
            chat: { id: -100444, type: 'channel', title: 'AI News FA' },
            message_id: 301,
          },
          text: 'معرفی بکاپ زنده',
        },
      } as Update['message'],
    });
    const tick = await app.tickJobs({ batchSize: 10 });
    expect(tick.completed).toBe(1);
    expect(sent.some((m) => m.chatId === -100888 && m.text?.includes('پاسخ هوشمند'))).toBe(true);

    // 6. Inspect Q&A History in private bot UI
    await cb(`qa:h:${channel.id}:1`);
    expect(sent.at(-1)?.text).toContain('تاریخچه پرسش‌وپاسخ گروه');
    expect(sent.at(-1)?.text).toContain('@kian_dev');
    expect(sent.at(-1)?.text).toContain('qa-fast');

    await db.close();
  });
});
