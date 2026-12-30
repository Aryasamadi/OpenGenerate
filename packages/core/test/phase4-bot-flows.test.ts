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

describe('Phase 4 Bot UI flows: sources CRUD, live test-run, auto-deleted credentials, discovered items', () => {
  it('supports adding, configuring, encrypting credentials, testing, polling, browsing items, and deleting a source in edit-in-place UI', async () => {
    const db = new SqliteDriver(':memory:');
    await migrate(db, 1_750_000_000);

    const calls: ApiCall[] = [];
    let msgSeq = 500;
    const api: BotApi = {
      async call(method: BotMethod, params?: unknown) {
        const p = (params ?? {}) as Record<string, unknown>;
        calls.push({ method: String(method), params: p });
        if (method === 'getMe') return { id: 999, is_bot: true, first_name: 'OG' } as never;
        if (method === 'getChat') {
          return { id: -100777888, type: 'channel', title: 'Tech Daily' } as never;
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

    const feedXml = `<?xml version="1.0"?>
      <rss version="2.0"><channel>
        <item>
          <guid>g1</guid>
          <title>Bot UI Integration Story</title>
          <link>https://demo.example.com/story-1</link>
          <description>Extracted cleanly from the interactive bot panel.</description>
        </item>
      </channel></rss>`;

    let seenAuthHeader: string | undefined;
    const mockFetch: HttpFetch = async (url, init) => {
      seenAuthHeader = init?.headers?.Authorization;
      return {
        status: 200,
        ok: true,
        url,
        headers: { get: () => null },
        text: async () => feedXml,
        json: async () => ({}) as never,
      };
    };

    const app = createApp({
      db,
      api,
      fetch: mockFetch,
      secretBox: SecretBox.fromBase64Key(SecretBox.generateKeyBase64()),
      logger: createConsoleLogger('error'),
    });

    let upd = 1;
    const sendText = async (text: string) => {
      await app.handleUpdate({
        update_id: upd++,
        message: {
          message_id: upd + 100,
          date: 1_750_000_000 + upd,
          chat: { id: 42, type: 'private', first_name: 'Arya' },
          from: { id: 42, is_bot: false, first_name: 'Arya' },
          text,
        },
      } as Update);
    };
    const click = async (data: string) => {
      await app.handleUpdate({
        update_id: upd++,
        callback_query: {
          id: `cb_${upd}`,
          from: { id: 42, is_bot: false, first_name: 'Arya' },
          chat_instance: 'ci',
          data,
          message: { message_id: msgSeq, date: 1_750_000_000, chat: { id: 42, type: 'private' } },
        },
      } as Update);
    };

    // Onboard in English & register channel
    await sendText('/start');
    await click('lang:en');
    const { channel } = await app.channels.registerChannel(42, -100777888);

    // Open channel detail -> see Sources button -> open Sources list -> pick RSS -> add source
    await click(`ch:v:${channel.id}`);
    const lastDetail = calls.filter((c) => c.method === 'editMessageText').at(-1);
    expect(JSON.stringify(lastDetail?.params?.reply_markup)).toContain(`src:l:${channel.id}:1`);

    await click(`src:l:${channel.id}:1`);
    await click(`src:a:${channel.id}`);
    await click(`src:ak:${channel.id}:rss`);
    await sendText('Demo RSS | https://demo.example.com/feed.xml');

    const { page: srcList } = await app.sources.listChannelSources(42, channel.id);
    expect(srcList.items).toHaveLength(1);
    const srcId = srcList.items[0]!.id;

    // Configure extractor rule via dialog
    await click(`src:c:${srcId}`);
    await sendText('maxItemsPerPoll=5\nlinkPattern=/story-');
    expect((await app.sources.getSourceForActor(42, srcId)).source.config.maxItemsPerPoll).toBe(5);

    // Save encrypted credentials -> user's secret message MUST be deleted & secret NEVER echoed!
    await click(`src:k:${srcId}`);
    await sendText('bearer my-ultra-secret-token-777');
    expect(calls.some((c) => c.method === 'deleteMessage')).toBe(true);
    const allOutboundText = calls
      .filter((c) => c.method === 'sendMessage' || c.method === 'editMessageText')
      .map((c) => String(c.params?.text ?? ''))
      .join('\n');
    expect(allOutboundText).not.toContain('my-ultra-secret-token-777');

    // Run live Test Run -> verifies decrypted Bearer token sent & preview rendered
    await click(`src:t:${srcId}`);
    expect(seenAuthHeader).toBe('Bearer my-ultra-secret-token-777');
    const testScreen = calls.filter((c) => c.method === 'editMessageText').at(-1);
    expect(String(testScreen?.params?.text)).toContain('Bot UI Integration Story');

    // Poll Now -> inserts item, then inspect Discovered Items list
    await click(`src:p:${srcId}`);
    await click(`src:i:${channel.id}:1`);
    const itemsScreen = calls.filter((c) => c.method === 'editMessageText').at(-1);
    expect(String(itemsScreen?.params?.text)).toContain('Bot UI Integration Story');

    // Cycle interval, pause, and delete with confirmation
    await click(`src:iv:${srcId}`);
    await click(`src:g:${srcId}`);
    expect((await app.sources.getSourceForActor(42, srcId)).source.isActive).toBe(false);
    await click(`src:d:${srcId}`);
    await click(`src:dc:${srcId}`);
    expect((await app.sources.listChannelSources(42, channel.id)).page.total).toBe(0);

    await db.close();
  });
});
