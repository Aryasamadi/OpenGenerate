import {
  createApp,
  createConsoleLogger,
  createTranslator,
  DomainError,
  detectAdapterFromBaseUrl,
  extractJsonFromAiOutput,
  formatUnexpectedErrorForUser,
  type HttpFetch,
  type HttpResponseLike,
  localizeDomainError,
  migrate,
  normalizeAiBaseUrl,
  SecretBox,
} from '@opengenerate/core';
import { describe, expect, it } from 'vitest';
import { SqliteDriver } from '../../node/src/drivers/sqlite.js';

function fakeClock(start = 1_760_000_000) {
  let t = start;
  return {
    now: () => t,
    advance: (sec: number) => {
      t += sec;
    },
  };
}

function jsonRes(body: unknown, status = 200, url = 'https://ai.example.com/'): HttpResponseLike {
  const txt = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    url,
    headers: { get: () => 'application/json' },
    text: async () => txt,
    json: async <T = unknown>() => JSON.parse(txt) as T,
  };
}

describe('AI Infrastructure Reliability, Self-Healing & Exact Error Reporting', () => {
  it('auto-normalizes bare provider URLs, detects Gemini OpenAI-compat, and strips <think> / trailing commas in JSON', () => {
    expect(normalizeAiBaseUrl('openai_compat', 'https://api.openai.com')).toBe(
      'https://api.openai.com/v1',
    );
    expect(normalizeAiBaseUrl('openai_compat', 'https://openrouter.ai')).toBe(
      'https://openrouter.ai/api/v1',
    );
    expect(normalizeAiBaseUrl('openai_compat', 'https://api.groq.com')).toBe(
      'https://api.groq.com/openai/v1',
    );
    expect(normalizeAiBaseUrl('openai_compat', 'https://api.avalai.ir')).toBe(
      'https://api.avalai.ir/v1',
    );
    expect(normalizeAiBaseUrl('anthropic', 'https://api.anthropic.com')).toBe(
      'https://api.anthropic.com/v1',
    );
    expect(normalizeAiBaseUrl('gemini', 'https://generativelanguage.googleapis.com')).toBe(
      'https://generativelanguage.googleapis.com/v1beta',
    );
    expect(
      detectAdapterFromBaseUrl('https://generativelanguage.googleapis.com/v1beta/openai'),
    ).toBe('openai_compat');
    expect(detectAdapterFromBaseUrl('https://generativelanguage.googleapis.com/v1beta')).toBe(
      'gemini',
    );

    // Strip <think> blocks and repair trailing commas cleanly
    const parsed = extractJsonFromAiOutput<{ title: string; ok: boolean }>(
      '<think>Let me analyze {draft} carefully...</think>\n```json\n{"title": "خبر مهم", "ok": true,}\n```',
    );
    expect(parsed).toEqual({ title: 'خبر مهم', ok: true });

    // Detect truncated JSON explicitly
    expect(() => extractJsonFromAiOutput('{"title": "خبر", "body": "متن ناتمام')).toThrow(
      /truncated/i,
    );
  });

  it('self-heals HTTP 400 (response_format, max_completion_tokens, temperature), /v1 404 fallback, HTTP-200 embedded errors & Gemini thought parts', async () => {
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());

    const seenPayloads: Array<{ url: string; body: Record<string, unknown> | null }> = [];
    let forceEmbedded402 = false;

    const mockFetch: HttpFetch = async (url, init) => {
      const parsedBody = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      seenPayloads.push({ url, body: parsedBody });

      // 1. Custom proxy without `/v1` that rejects response_format, max_tokens, and temperature!
      if (url === 'https://strict-proxy.example.com/chat/completions') {
        return jsonRes({ error: { message: 'Not Found' } }, 404, url);
      }
      if (url === 'https://strict-proxy.example.com/v1/chat/completions') {
        if (forceEmbedded402) {
          return jsonRes(
            { error: { code: 402, message: 'Insufficient credits on OpenRouter account' } },
            200,
            url,
          );
        }
        if (parsedBody?.response_format) {
          return jsonRes(
            { error: { message: 'response_format json_object is not supported by this model' } },
            400,
            url,
          );
        }
        if (parsedBody?.max_tokens !== undefined) {
          return jsonRes(
            {
              error: {
                message:
                  "Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead.",
              },
            },
            400,
            url,
          );
        }
        if (parsedBody?.temperature !== undefined) {
          return jsonRes(
            { error: { message: 'temperature is not supported for this reasoning model' } },
            400,
            url,
          );
        }
        return jsonRes(
          {
            model: 'o3-mini',
            choices: [
              {
                message: { content: '<think>reasoning</think>{"answer":"healed"}' },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 20, completion_tokens: 15 },
          },
          200,
          url,
        );
      }

      // 2. Gemini 2.5 thinking model rejecting responseMimeType + returning thought:true part
      if (url.includes('gemini-gw.example.com/v1beta/models/gemini-2.5-flash:generateContent')) {
        const genCfg = (parsedBody?.generationConfig ?? {}) as Record<string, unknown>;
        if (genCfg.responseMimeType) {
          return jsonRes(
            { error: { message: 'response_mime_type application/json is not supported' } },
            400,
            url,
          );
        }
        return jsonRes(
          {
            candidates: [
              {
                content: {
                  parts: [
                    { text: 'internal chain of thought {broken', thought: true },
                    { text: '{"result":"gemini_ok"}' },
                  ],
                },
                finishReason: 'STOP',
              },
            ],
            usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 12 },
          },
          200,
          url,
        );
      }

      return jsonRes({ error: { message: 'unexpected url' } }, 404, url);
    };

    const app = createApp({
      db,
      api: {
        async call() {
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
    const p1 = await app.ai.createProvider(1, {
      scope: 'public',
      name: 'Strict Proxy',
      adapter: 'openai_compat',
      baseUrl: 'https://strict-proxy.example.com',
      apiKey: 'sk-strict-test',
      priority: 10,
      maxRetries: 0,
      initialModelId: 'o3-mini',
    });

    // Self-heals 404 -> /v1, drops response_format, swaps max_tokens -> max_completion_tokens, drops temperature!
    const { data } = await app.ai.completeJson<{ answer: string }>({
      operation: 'process',
      messages: [{ role: 'user', content: 'Return JSON' }],
      temperature: 0.4,
      maxTokens: 4096,
    });
    expect(data).toEqual({ answer: 'healed' });

    // Confirm legacy 2048/4096 floor worked AND model automatically learned supportsJson = false!
    const modelsAfter = await app.ai.listProviderModels(1, p1.id, 1);
    expect(modelsAfter.page.items[0]!.supportsJson).toBe(false);
    const healedCall = seenPayloads.at(-1)!;
    expect(healedCall.body?.max_completion_tokens).toBe(4096);
    expect(healedCall.body?.response_format).toBeUndefined();

    // Embedded HTTP-200 { error: { code: 402 } } surfaces cleanly with exact HTTP 402!
    forceEmbedded402 = true;
    await expect(
      app.ai.complete({ operation: 'qa', messages: [{ role: 'user', content: 'Hi' }] }),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      details: expect.objectContaining({
        httpStatus: 402,
      }),
    });

    // Switch to Gemini 2.5 thinking provider and verify thought:true stripping + responseMimeType fallback
    await app.ai.updateProvider(1, p1.id, { isActive: false });
    await app.ai.createProvider(1, {
      scope: 'public',
      name: 'Gemini GW',
      adapter: 'gemini',
      baseUrl: 'https://gemini-gw.example.com/v1beta',
      apiKey: 'AIzaTestKey1234567890',
      priority: 10,
      initialModelId: 'gemini-2.5-flash',
    });
    const gemRes = await app.ai.completeJson<{ result: string }>({
      operation: 'process',
      messages: [{ role: 'user', content: 'Return JSON' }],
    });
    expect(gemRes.data).toEqual({ result: 'gemini_ok' });

    await db.close();
  });

  it('auto-resets circuit breaker on credential edit, tests completion even when /models returns 403, and shows exact HTTP 403/404 in Persian popups & banners', async () => {
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());

    const apiCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
    let mode: 'fail403' | 'models403_comp_ok' = 'fail403';
    let lastCompMaxTokens = 0;

    const mockFetch: HttpFetch = async (url, init) => {
      if (url.endsWith('/models')) {
        return jsonRes(
          { error: { message: 'Country, region, or territory not supported' } },
          403,
          url,
        );
      }
      if (url.endsWith('/chat/completions')) {
        const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
        lastCompMaxTokens = Number(body.max_tokens ?? 0);
        if (mode === 'fail403') {
          return jsonRes(
            { error: { message: 'Country, region, or territory not supported' } },
            403,
            url,
          );
        }
        return jsonRes(
          {
            model: 'gpt-4o-mini',
            choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 5, completion_tokens: 2 },
          },
          200,
          url,
        );
      }
      return jsonRes({ error: { message: 'Model xyz not found' } }, 404, url);
    };

    const app = createApp({
      db,
      api: {
        async call(method, params) {
          apiCalls.push({
            method: String(method),
            params: (params ?? {}) as Record<string, unknown>,
          });
          if (method === 'sendMessage') return { message_id: 101 } as never;
          return true as never;
        },
      },
      fetch: mockFetch,
      clock,
      logger: createConsoleLogger('error'),
      secretBox: SecretBox.fromBase64Key(SecretBox.generateKeyBase64()),
      superAdminIds: [1],
    });

    await app.users.upsertFromTelegram({
      id: 1,
      firstName: 'Admin',
      languageCode: 'fa',
      isBootstrapSuperAdmin: true,
    });
    await app.users.setLocale(1, 'fa');

    const provider = await app.ai.createProvider(1, {
      scope: 'public',
      name: 'Region Test GW',
      adapter: 'openai_compat',
      baseUrl: 'https://region-gw.example.com/v1',
      apiKey: 'sk-old-bad-key-1234567890',
      initialModelId: 'gpt-4o-mini',
      maxRetries: 0,
    });

    // Simulate tapping "تست اتصال" when provider returns HTTP 403
    await app.handleUpdate({
      update_id: 1,
      callback_query: {
        id: 'cb-403',
        from: { id: 1, is_bot: false, first_name: 'Admin', language_code: 'fa' },
        chat_instance: 'ci1',
        data: `ai:test:${provider.id}`,
        message: {
          message_id: 50,
          date: clock.now(),
          chat: { id: 1, type: 'private' },
          text: 'panel',
        },
      },
    } as never);

    // 1. Test completion used >= 256 tokens (not 16!)
    expect(lastCompMaxTokens).toBeGreaterThanOrEqual(256);

    // 2. Callback popup MUST show exact HTTP 403 & provider message — NOT vague "جزئیات را ببینید"!
    const answerCall = apiCalls.find((c) => c.method === 'answerCallbackQuery');
    expect(String(answerCall?.params.text ?? '')).toContain('403');
    expect(String(answerCall?.params.text ?? '')).toContain('Country, region');
    expect(String(answerCall?.params.text ?? '')).not.toContain('جزئیات را ببینید');

    // 3. Edited provider detail banner ALSO contains exact HTTP 403 & provider error!
    const editCall = apiCalls.find((c) => c.method === 'editMessageText');
    expect(String(editCall?.params.text ?? '')).toContain('403');
    expect(String(editCall?.params.text ?? '')).toContain('Country, region');

    // 4. Open circuit via real traffic failures, then fix API key -> circuit MUST auto-reset!
    for (let i = 0; i < 2; i++) {
      await expect(
        app.ai.complete({ operation: 'qa', messages: [{ role: 'user', content: 'Hi' }] }),
      ).rejects.toThrow(/403/);
    }
    expect(
      (await app.ai.getProviderForActor(1, provider.id)).provider.circuitOpenUntil,
    ).not.toBeNull();

    mode = 'models403_comp_ok';
    const fixed = await app.ai.updateProvider(1, provider.id, { apiKey: 'sk-new-good-key-987654' });
    expect(fixed.circuitOpenUntil).toBeNull();
    expect(fixed.consecutiveFailures).toBe(0);

    // 5. Even when GET /models returns 403, testProviderConnection succeeds via completion on defaultModel!
    const retest = await app.ai.testProviderConnection(1, provider.id);
    expect(retest.ok).toBe(true);
    expect(retest.completionTested).toBe(true);

    // 6. localizeDomainError preserves HTTP 404 & redacts secrets
    const tr = createTranslator('fa');
    const err404 = new DomainError('CONFLICT', 'All AI providers failed: HTTP 404: model missing', {
      aiFailureKind: 'unsupported_model',
      httpStatus: 404,
      providerName: 'OpenRouter',
      modelId: 'bad/model',
      rawError: 'HTTP 404: No endpoints found for bad/model with Bearer sk-secretkey12345678901234',
    });
    const localized = localizeDomainError(err404, tr, 'fa');
    expect(localized).toContain('404');
    expect(localized).toContain('OpenRouter/bad/model');
    expect(localized).not.toContain('sk-secretkey12345678901234');

    // 7. formatUnexpectedErrorForUser shows exact HTTP code instead of opaque internal_error
    const unexpected = formatUnexpectedErrorForUser(new Error('HTTP 502 Bad Gateway'), 'fa');
    expect(unexpected).toContain('502');
    expect(unexpected).not.toContain('لحظاتی دیگر دوباره تلاش کنید');

    await db.close();
  });

  it('prevents 14-day scheduler deadlocks on dead source/item jobs, auto-recovers recent failed items, and fails over immediately in diagnostics', async () => {
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());

    let p1Attempts = 0;
    let articlePageFetches = 0;

    const mockFetch: HttpFetch = async (url) => {
      if (url === 'https://feed.example.com/rss.xml') {
        return {
          status: 200,
          ok: true,
          url,
          headers: { get: () => 'application/xml' },
          text: async () =>
            `<rss version="2.0"><channel>
              <item><guid>g1</guid><title>Article One</title><link>https://feed.example.com/a1</link><description>Short</description></item>
              <item><guid>g2</guid><title>Article Two</title><link>https://feed.example.com/a2</link><description>Short</description></item>
              <item><guid>g3</guid><title>Article Three</title><link>https://feed.example.com/a3</link><description>Short</description></item>
            </channel></rss>`,
          json: async () => ({}) as never,
        };
      }
      if (url.startsWith('https://feed.example.com/a')) {
        articlePageFetches++;
        return {
          status: 200,
          ok: true,
          url,
          headers: { get: () => 'text/html' },
          text: async () =>
            '<html><body><article><p>Full article content here.</p></article></body></html>',
          json: async () => ({}) as never,
        };
      }
      if (url.includes('broken-p1.example.com')) {
        p1Attempts++;
        return jsonRes({ error: { message: 'Temporary 503 overload' } }, 503, url);
      }
      if (url.includes('fast-p2.example.com')) {
        return jsonRes(
          {
            model: 'fast-model',
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    title: 'خبر آزمایشی سریع',
                    body: 'این یک خبر آزمایشی کامل و کوتاه برای بررسی عملکرد سریع تست کانال است.',
                    deep_article:
                      '<b>📌 تصویر کلی ماجرا</b>\nگزارش تکمیلی آزمایشی برای نمایش در ربات با جزئیات بیشتر.',
                    summary: 'خلاصه خبر.',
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
            usage: { prompt_tokens: 40, completion_tokens: 60 },
          },
          200,
          url,
        );
      }
      return jsonRes({ error: { message: 'unexpected' } }, 404, url);
    };

    const app = createApp({
      db,
      api: {
        async call(method, params) {
          const p = (params ?? {}) as Record<string, unknown>;
          if (method === 'getMe')
            return { id: 999, is_bot: true, first_name: 'OG', username: 'og_bot' } as never;
          if (method === 'getChat')
            return { id: Number(p.chat_id), type: 'channel', title: 'Auto Chan' } as never;
          if (method === 'getChatMember') {
            return (
              Number(p.user_id) === 999
                ? { status: 'administrator', can_post_messages: true }
                : { status: 'creator' }
            ) as never;
          }
          if (method === 'sendMessage') return { message_id: 500 } as never;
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
    const { channel } = await app.channels.registerChannel(1, -100999888);
    await app.channels.updatePublishingSettings(1, channel.id, { publishMode: 'auto' });
    const src = await app.sources.createSource(1, channel.id, {
      name: 'Fast Feed',
      kind: 'rss',
      url: 'https://feed.example.com/rss.xml',
    });

    // Configure P1 (broken 503 with maxRetries=2) and P2 (healthy fallback)
    await app.ai.createProvider(1, {
      scope: 'public',
      name: 'Broken P1',
      adapter: 'openai_compat',
      baseUrl: 'https://broken-p1.example.com/v1',
      apiKey: 'sk-p1',
      priority: 10,
      maxRetries: 2,
      initialModelId: 'slow-model',
    });
    await app.ai.createProvider(1, {
      scope: 'public',
      name: 'Fast P2',
      adapter: 'openai_compat',
      baseUrl: 'https://fast-p2.example.com/v1',
      apiKey: 'sk-p2',
      priority: 20,
      maxRetries: 0,
      initialModelId: 'fast-model',
    });

    // 1. Diagnostic caps full-article fetches to 1 AND fails over from P1 after ONLY 1 attempt (maxProviderRetries=0)!
    const diag = await app.pipeline.runChannelDiagnostic(1, channel.id, { sendTestPost: false });
    expect(diag.ok).toBe(true);
    expect(articlePageFetches).toBe(1);
    expect(p1Attempts).toBe(1);

    // 2. Source poll scheduler recovers after a dead poll job once 5-min bucket advances (no 14-day deadlock!)
    expect(await app.scheduleDueSources()).toBe(1);
    const [pollJob] = await app.jobs.claim(1, 60);
    await app.jobs.fail(pollJob!, 'simulated serverless timeout', null); // dead!
    // Same 5-min bucket -> deduped; after 5 min -> cleanly re-enqueued!
    expect(await app.scheduleDueSources()).toBe(0);
    clock.advance(301);
    expect(await app.scheduleDueSources()).toBe(1);

    // 3. Stuck 'processing' item is unstuck & re-enqueued automatically after 10-min bucket (no 14-day deadlock!)
    const { item } = await app.contentItems.insertIfNew({
      channelId: channel.id,
      sourceId: src.id,
      externalId: 'stuck-1',
      canonicalUrl: 'https://feed.example.com/stuck-1',
      dedupeHash: 'hash-stuck-1',
      contentHash: null,
      title: 'Stuck Story',
      bodyText: 'Story body for stuck recovery test.',
      summary: null,
      author: null,
      publishedAt: clock.now(),
      media: [],
      tags: [],
    });
    expect((await app.schedulePipeline()).processJobs).toBe(1);
    const [procJob] = await app.jobs.claim(1, 60);
    await app.contentItems.setStatus(item!.id, 'processing');
    await app.jobs.fail(procJob!, 'simulated worker crash', null);
    clock.advance(605);
    expect((await app.schedulePipeline()).processJobs).toBe(1);

    // 4. Recent 'failed' item is auto-recovered when owner runs manual queue processing
    await app.contentItems.setStatus(item!.id, 'failed');
    const manualRes = await app.pipeline.processChannelPending(1, channel.id, 5);
    expect(manualRes.scheduled).toBe(1);
    expect(manualRes.errors).toBe(0);

    await db.close();
  });
});
