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

describe('Phase 5 Bot UI flows: custom Base URL, optional model, auto-deleted key, paginated & searchable Model Explorer', () => {
  it('lets Super Admin add a custom-base-URL provider without typing a model, auto-opens searchable paginated Model Explorer, toggles models, and runs Live Ping', async () => {
    const db = new SqliteDriver(':memory:');
    await migrate(db, 1_760_000_000);

    const calls: ApiCall[] = [];
    let msgSeq = 600;
    const api: BotApi = {
      async call(method: BotMethod, params?: unknown) {
        const p = (params ?? {}) as Record<string, unknown>;
        calls.push({ method: String(method), params: p });
        if (method === 'sendMessage') return { message_id: ++msgSeq } as never;
        return true as never;
      },
    };

    // 18 remote models across multiple families so pagination (8/page -> 3 pages), chips & search are all exercised!
    const catalog = [
      { id: 'deepseek/deepseek-chat:free', name: 'DeepSeek Chat Free', context_length: 64000 },
      { id: 'deepseek/deepseek-r1:free', name: 'DeepSeek R1 Free', context_length: 64000 },
      ...Array.from({ length: 8 }, (_, i) => ({
        id: `openai/gpt-4o-v${i + 1}`,
        name: `GPT-4o v${i + 1}`,
        context_length: 128000,
      })),
      ...Array.from({ length: 8 }, (_, i) => ({
        id: `google/gemini-2.5-flash-v${i + 1}`,
        name: `Gemini Flash v${i + 1}`,
        context_length: 1000000,
      })),
    ];

    const mockFetch: HttpFetch = async (url, init) => {
      if (url === 'https://my-gateway.example.com/v1/models') {
        return {
          status: 200,
          ok: true,
          url,
          headers: { get: () => 'application/json' },
          text: async () => JSON.stringify({ data: catalog }),
          json: async () => ({ data: catalog }) as never,
        };
      }
      if (url === 'https://my-gateway.example.com/v1/chat/completions') {
        expect(init?.headers?.Authorization).toBe('Bearer sk-super-secret-ui-key');
        return {
          status: 200,
          ok: true,
          url,
          headers: { get: () => 'application/json' },
          text: async () =>
            JSON.stringify({
              choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 8, completion_tokens: 2 },
            }),
          json: async () => ({}) as never,
        };
      }
      // Simulate custom Gemini proxy that does NOT support GET /models -> graceful manual fallback
      return {
        status: 404,
        ok: false,
        url,
        headers: { get: () => 'application/json' },
        text: async () => JSON.stringify({ error: { message: 'Models listing disabled' } }),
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

    let upd = 1;
    const sendText = async (text: string) => {
      await app.handleUpdate({
        update_id: upd++,
        message: {
          message_id: upd + 200,
          date: 1_760_000_000 + upd,
          chat: { id: 1, type: 'private', first_name: 'Admin' },
          from: { id: 1, is_bot: false, first_name: 'Admin' },
          text,
        },
      } as Update);
    };
    const click = async (data: string) => {
      await app.handleUpdate({
        update_id: upd++,
        callback_query: {
          id: `cb_${upd}`,
          from: { id: 1, is_bot: false, first_name: 'Admin' },
          chat_instance: 'ci',
          data,
          message: { message_id: msgSeq, date: 1_760_000_000, chat: { id: 1, type: 'private' } },
        },
      } as Update);
    };

    // Onboard admin -> Admin Panel -> AI Infrastructure -> Add Custom OpenAI-Compat URL
    await sendText('/start');
    await click('lang:en');
    await click('ai:pl:1');
    await click('ai:a:p');
    await click('ai:ap:p:co');
    await sendText('My Gateway | https://my-gateway.example.com/v1');
    // Submit ONLY the API key (NO model typed!)
    await sendText('sk-super-secret-ui-key');

    // Secret message MUST be deleted AND secret NEVER echoed in any outbound bot message!
    expect(calls.some((c) => c.method === 'deleteMessage')).toBe(true);
    const allTexts = calls
      .filter((c) => c.method === 'sendMessage' || c.method === 'editMessageText')
      .map((c) => String(c.params?.text ?? ''))
      .join('\n');
    expect(allTexts).not.toContain('sk-super-secret-ui-key');

    // Automatically jumped into the Paginated Model Explorer showing 18 models (Page 1/3)!
    const explorerFresh = calls.filter((c) => c.method === 'sendMessage').at(-1);
    expect(String(explorerFresh?.params?.text)).toContain('Model Explorer');
    expect(String(explorerFresh?.params?.text)).toContain('18');
    expect(String(explorerFresh?.params?.text)).toContain('1/3');

    const providers = await app.ai.listPublicProviders(1);
    const pid = providers.items[0]!.id;

    // Paginate to Page 2
    await click(`ai:br:${pid}:2`);
    const page2Screen = calls.filter((c) => c.method === 'editMessageText').at(-1);
    expect(String(page2Screen?.params?.text)).toContain('2/3');

    // Tap "Free" quick-filter chip (index 0) -> narrows 18 models to 2 free DeepSeek models!
    await click(`ai:bf:${pid}:0`);
    const freeScreen = calls.filter((c) => c.method === 'editMessageText').at(-1);
    expect(String(freeScreen?.params?.text)).toContain('Matching: <code>2</code>');

    // Clear filter & run interactive text search "flash v5"
    await click(`ai:bc:${pid}`);
    await click(`ai:bs:${pid}`);
    await sendText('flash v5');
    const searchScreen = calls.filter((c) => c.method === 'sendMessage').at(-1);
    expect(String(searchScreen?.params?.text)).toContain('Matching: <code>1</code>');

    // Extract callback_data for the matched model toggle button and tap it!
    const kbJson = JSON.stringify(searchScreen?.params?.reply_markup);
    const toggleMatch = new RegExp(`ai:bt:${pid}:(\\d+)`).exec(kbJson);
    expect(toggleMatch).not.toBeNull();
    await click(toggleMatch![0]);

    // Verify model is now enabled, open Enabled Models -> Model Detail -> Live Ping Test!
    const enabledList = await app.ai.listProviderModels(1, pid);
    expect(enabledList.page.total).toBe(1);
    expect(enabledList.page.items[0]!.modelId).toBe('google/gemini-2.5-flash-v5');
    const mid = enabledList.page.items[0]!.id;

    await click(`ai:mv:${mid}`);
    await click(`ai:mt:${mid}`);
    const pingScreen = calls.filter((c) => c.method === 'editMessageText').at(-1);
    expect(String(pingScreen?.params?.text)).toContain('Ping OK!');

    // Open Health & Usage report
    await click('ai:st');
    const healthScreen = calls.filter((c) => c.method === 'editMessageText').at(-1);
    expect(String(healthScreen?.params?.text)).toContain('AI Health');

    // Test graceful fallback when a custom Gemini proxy returns 404 on /models
    await click('ai:a:p');
    await click('ai:ap:p:cg');
    await sendText('No-List Gemini | https://nolist-gem.example.com/v1beta');
    await sendText('gem-key-123');
    const fallbackScreen = calls.filter((c) => c.method === 'sendMessage').at(-1);
    expect(String(fallbackScreen?.params?.text)).toContain('Add Model Manually');

    await db.close();
  });
});
