import type { Update } from '@grammyjs/types';
import {
  type BotApi,
  type BotMethod,
  createApp,
  createConsoleLogger,
  type HttpFetch,
  migrate,
  SecretBox,
} from '@opengenerate/core';
import { describe, expect, it } from 'vitest';
import { SqliteDriver } from '../../node/src/drivers/sqlite.js';

interface ApiCall {
  method: string;
  params?: Record<string, unknown>;
}

describe('Phase 6 Bot UI flows: E2E test, Process Discovered, Review Queue, Edit Body, Delete/Recover & Publish Now', () => {
  it('completes full editorial review and publishing workflow inside edit-in-place Telegram panel', async () => {
    const db = new SqliteDriver(':memory:');
    await migrate(db, 1_765_000_000);

    const calls: ApiCall[] = [];
    let msgSeq = 700;
    const api: BotApi = {
      async call(method: BotMethod, params?: unknown) {
        const p = (params ?? {}) as Record<string, unknown>;
        calls.push({ method: String(method), params: p });
        if (method === 'getMe') return { id: 999, is_bot: true, first_name: 'OG' } as never;
        if (method === 'getChat') {
          return { id: -100888999, type: 'channel', title: 'Editorial Lab' } as never;
        }
        if (method === 'getChatMember') {
          if (Number(p.user_id) === 999) {
            return { status: 'administrator', can_post_messages: true } as never;
          }
          return { status: 'creator' } as never;
        }
        if (method === 'sendMessage') return { message_id: ++msgSeq } as never;
        return true as never;
      },
    };

    const mockFetch: HttpFetch = async (url) => {
      if (url === 'https://lab.example.com/feed.xml') {
        return {
          status: 200,
          ok: true,
          url,
          headers: { get: () => null },
          text: async () =>
            `<rss version="2.0"><channel><item><guid>lab-1</guid><title>UI Flow Article</title><link>https://lab.example.com/1</link><description>Editorial workflow test story.</description></item></channel></rss>`,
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
                    title: 'Processed UI Headline',
                    body: 'Clean AI-rewritten summary ready for review.',
                    summary: 'Summary.',
                    category: 'Tech',
                    hashtags: ['OpenGenerate'],
                    relevance_score: 91,
                    is_ad: false,
                    ad_reason: null,
                  }),
                },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 40, completion_tokens: 25 },
          }),
        json: async () => ({}) as never,
      };
    };

    const app = createApp({
      db,
      api,
      fetch: mockFetch,
      secretBox: SecretBox.fromBase64Key(SecretBox.generateKeyBase64()),
      logger: createConsoleLogger('error'),
      superAdminIds: [1],
    });

    await app.users.upsertFromTelegram({ id: 1, firstName: 'Admin', isBootstrapSuperAdmin: true });
    await app.ai.createProvider(1, {
      scope: 'public',
      name: 'Lab AI',
      adapter: 'openai_compat',
      baseUrl: 'https://ai.example.com/v1',
      apiKey: 'k',
      initialModelId: 'gpt-4o-mini',
    });

    let upd = 1;
    const sendText = async (text: string) => {
      await app.handleUpdate({
        update_id: upd++,
        message: {
          message_id: upd + 300,
          date: 1_765_000_000 + upd,
          chat: { id: 42, type: 'private', first_name: 'Editor' },
          from: { id: 42, is_bot: false, first_name: 'Editor' },
          text,
        },
      } as Update);
    };
    const click = async (data: string) => {
      await app.handleUpdate({
        update_id: upd++,
        callback_query: {
          id: `cb_${upd}`,
          from: { id: 42, is_bot: false, first_name: 'Editor' },
          chat_instance: 'ci',
          data,
          message: { message_id: msgSeq, date: 1_765_000_000, chat: { id: 42, type: 'private' } },
        },
      } as Update);
    };

    await sendText('/start');
    await click('lang:en');
    const { channel } = await app.channels.registerChannel(42, -100888999);
    const src = await app.sources.createSource(42, channel.id, {
      name: 'Lab RSS',
      kind: 'rss',
      url: 'https://lab.example.com/feed.xml',
    });
    await app.sources.pollSourceManual(42, src.id);

    // 1. Tap Full Channel Test -> sends live progress bar status message & edits to Quick Report
    await click(`pip:e2e:${channel.id}`);
    const e2eScreen = calls.filter((c) => c.method === 'editMessageText').at(-1);
    expect(String(e2eScreen?.params?.text)).toContain('Channel &amp; AI Diagnostic');
    expect(String(e2eScreen?.params?.text)).toContain('Test completed &amp; published!');
    expect(String(e2eScreen?.params?.text)).toContain('Processed UI Headline');
    expect(String(e2eScreen?.params?.text)).toContain('100%');

    // 2. Tap Process Discovered -> creates pending_review post -> open detail
    await click(`pip:proc:${channel.id}`);
    const listRes = await app.pipeline.listChannelPosts(42, channel.id, 'pending', 1);
    expect(listRes.page.total).toBe(1);
    const postId = listRes.page.items[0]!.id;

    // 3. Edit body via dialog, soft-delete, recover, and Publish Now!
    await click(`pip:v:${postId}`);
    await click(`pip:ed:${postId}`);
    await sendText('<b>Final Approved Copy</b> ready for subscribers.');
    await click(`pip:dl:${postId}`);
    await click(`pip:rc:${postId}`);
    await click(`pip:pn:${postId}`);

    // Verify published to the actual Telegram channel (-100888999)!
    const channelPostCall = calls
      .filter((c) => c.method === 'sendMessage' && Number(c.params?.chat_id) === -100888999)
      .at(-1);
    expect(channelPostCall).toBeDefined();
    expect(String(channelPostCall?.params?.text)).toContain('<b>Final Approved Copy</b>');
    expect((await app.pipeline.getPostForActor(42, postId)).post.status).toBe('published');

    await db.close();
  });
});
