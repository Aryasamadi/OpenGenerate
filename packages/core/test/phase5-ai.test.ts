import {
  createApp,
  createConsoleLogger,
  extractJsonFromAiOutput,
  type HttpFetch,
  type HttpResponseLike,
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

describe('Phase 5 AI Base URL normalization & JSON output extraction', () => {
  it('normalizes custom base URLs across all 3 adapters and blocks SSRF targets', () => {
    expect(normalizeAiBaseUrl('openai_compat', 'https://my-proxy.example.com/api/v1/')).toBe(
      'https://my-proxy.example.com/api/v1',
    );
    expect(
      normalizeAiBaseUrl('openai_compat', 'https://my-proxy.example.com/v1/chat/completions'),
    ).toBe('https://my-proxy.example.com/v1');
    expect(normalizeAiBaseUrl('anthropic', 'https://claude-gw.example.com/v1/messages/')).toBe(
      'https://claude-gw.example.com/v1',
    );
    expect(normalizeAiBaseUrl('gemini', 'https://gem-gw.example.com/v1beta/models/')).toBe(
      'https://gem-gw.example.com/v1beta',
    );

    // SSRF targets rejected unless allowPrivateUrls is explicitly true
    expect(() => normalizeAiBaseUrl('openai_compat', 'http://127.0.0.1:11434/v1')).toThrow();
    expect(() => normalizeAiBaseUrl('anthropic', 'http://169.254.169.254/v1')).toThrow();
    expect(normalizeAiBaseUrl('openai_compat', 'http://127.0.0.1:11434/v1', true)).toBe(
      'http://127.0.0.1:11434/v1',
    );
  });

  it('extracts JSON from raw, markdown-fenced, and prose-wrapped AI outputs', () => {
    expect(extractJsonFromAiOutput<{ ok: boolean }>('{"ok":true}')).toEqual({ ok: true });
    expect(
      extractJsonFromAiOutput<{ score: number }>(
        'Here is the result:\n```json\n{"score": 92}\n```',
      ),
    ).toEqual({ score: 92 });
    expect(
      extractJsonFromAiOutput<{ tags: string[] }>('Summary -> {"tags": ["ai", "tech"]} <- done'),
    ).toEqual({ tags: ['ai', 'tech'] });
    expect(() => extractJsonFromAiOutput('not json at all')).toThrow(/not valid JSON/i);
  });
});

describe('Phase 5 Multi-Provider AI Service: custom base URLs, searchable catalog, circuit breaker, BYOK & repair', () => {
  it('supports custom base URLs on all adapters, optional model + paginated/searchable catalog, circuit breaker fallback, JSON repair & BYOK', async () => {
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());

    const calls: Array<{
      url: string;
      method: string;
      headers: Record<string, string>;
      body?: string;
    }> = [];
    let openAiMode: 'ok' | 'fail500' | 'bad_json_once' = 'ok';
    let badJsonServed = false;

    const remoteOpenAiModels = [
      { id: 'openai/gpt-4o', name: 'GPT-4o', context_length: 128000 },
      { id: 'openai/gpt-4o-mini', name: 'GPT-4o Mini', context_length: 128000 },
      { id: 'deepseek/deepseek-chat:free', name: 'DeepSeek Chat Free', context_length: 64000 },
      { id: 'deepseek/deepseek-r1:free', name: 'DeepSeek R1 Free', context_length: 64000 },
      { id: 'anthropic/claude-sonnet-4-5', name: 'Claude Sonnet 4.5', context_length: 200000 },
      { id: 'google/gemini-2.5-flash', name: 'Gemini 2.5 Flash', context_length: 1000000 },
      {
        id: 'meta-llama/llama-3.3-70b-instruct:free',
        name: 'Llama 3.3 70B',
        context_length: 131072,
      },
      { id: 'qwen/qwen-2.5-72b', name: 'Qwen 2.5 72B', context_length: 131072 },
      { id: 'mistralai/mistral-large', name: 'Mistral Large', context_length: 128000 },
      { id: 'cohere/command-r-plus', name: 'Command R+', context_length: 128000 },
    ];

    const mockFetch: HttpFetch = async (url, init) => {
      calls.push({
        url,
        method: init?.method ?? 'GET',
        headers: { ...(init?.headers ?? {}) },
        body: init?.body,
      });

      // 1. Custom OpenAI-compat gateway
      if (url === 'https://gw-openai.example.com/custom/v1/models') {
        expect(init?.headers?.Authorization).toBe('Bearer oa-secret-key');
        return jsonRes({ data: remoteOpenAiModels }, 200, url);
      }
      if (url === 'https://gw-openai.example.com/custom/v1/chat/completions') {
        if (openAiMode === 'fail500') {
          return jsonRes({ error: { message: 'Upstream overloaded' } }, 500, url);
        }
        if (openAiMode === 'bad_json_once' && !badJsonServed) {
          badJsonServed = true;
          return jsonRes(
            {
              choices: [{ message: { content: 'Sorry I forgot JSON!' }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 10, completion_tokens: 5 },
            },
            200,
            url,
          );
        }
        return jsonRes(
          {
            model: 'openai/gpt-4o-mini',
            choices: [
              {
                message: { content: '{"summary":"Cleaned JSON","score":88}' },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 100, completion_tokens: 40 },
          },
          200,
          url,
        );
      }

      // 2. Custom Anthropic gateway
      if (url === 'https://gw-anthropic.example.com/proxy/v1/models?limit=100') {
        expect(init?.headers?.['x-api-key']).toBe('anth-secret-key');
        return jsonRes(
          {
            data: [
              {
                id: 'claude-sonnet-4-5',
                display_name: 'Claude Sonnet 4.5',
                max_input_tokens: 200000,
              },
              {
                id: 'claude-3-5-haiku',
                display_name: 'Claude Haiku 3.5',
                max_input_tokens: 200000,
              },
            ],
          },
          200,
          url,
        );
      }
      if (url === 'https://gw-anthropic.example.com/proxy/v1/messages') {
        expect(init?.headers?.['x-api-key']).toBe('anth-secret-key');
        expect(init?.headers?.['anthropic-version']).toBe('2023-06-01');
        return jsonRes(
          {
            model: 'claude-sonnet-4-5',
            content: [{ type: 'text', text: 'Hello from custom Anthropic base URL!' }],
            stop_reason: 'end_turn',
            usage: { input_tokens: 50, output_tokens: 25 },
          },
          200,
          url,
        );
      }

      // 3. Custom Gemini gateway (key via header, NEVER query param!)
      if (url === 'https://gw-gemini.example.com/mirror/v1beta/models?pageSize=200') {
        expect(init?.headers?.['x-goog-api-key']).toBe('gem-secret-key');
        expect(url).not.toContain('gem-secret-key');
        return jsonRes(
          {
            models: [
              {
                name: 'models/gemini-2.5-flash',
                displayName: 'Gemini 2.5 Flash',
                inputTokenLimit: 1048576,
                outputTokenLimit: 8192,
                supportedGenerationMethods: ['generateContent'],
              },
              {
                name: 'models/text-embedding-004',
                displayName: 'Text Embedding',
                supportedGenerationMethods: ['embedContent'], // filtered out!
              },
            ],
          },
          200,
          url,
        );
      }
      if (
        url ===
        'https://gw-gemini.example.com/mirror/v1beta/models/gemini-2.5-flash:generateContent'
      ) {
        expect(init?.headers?.['x-goog-api-key']).toBe('gem-secret-key');
        expect(url).not.toContain('gem-secret-key');
        return jsonRes(
          {
            candidates: [
              {
                content: { parts: [{ text: 'OK from custom Gemini!' }] },
                finishReason: 'STOP',
              },
            ],
            usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 6 },
          },
          200,
          url,
        );
      }

      return jsonRes({ error: 'unknown mock route' }, 404, url);
    };

    const secretBox = SecretBox.fromBase64Key(SecretBox.generateKeyBase64());
    const app = createApp({
      db,
      api: {
        async call(method, params) {
          const p = params as Record<string, unknown> | undefined;
          if (method === 'getMe') return { id: 999, is_bot: true, first_name: 'OG' } as never;
          if (method === 'getChat') {
            return { id: Number(p?.chat_id), type: 'channel', title: 'AI Chan' } as never;
          }
          if (method === 'getChatMember') {
            if (Number(p?.user_id) === 999) {
              return { status: 'administrator', can_post_messages: true } as never;
            }
            return { status: 'creator' } as never;
          }
          return true as never;
        },
      },
      fetch: mockFetch,
      clock,
      logger: createConsoleLogger('error'),
      secretBox,
      superAdminIds: [1],
    });

    await app.users.upsertFromTelegram({ id: 1, firstName: 'Admin', isBootstrapSuperAdmin: true });
    await app.users.upsertFromTelegram({ id: 10, firstName: 'FreeUser' });
    await app.users.upsertFromTelegram({ id: 20, firstName: 'ProUser' });
    const plans = await app.plans.listAllPlans(1);
    const proPlan = plans.find((p) => p.slug === 'pro')!;
    await app.plans.activatePlanForUser(20, proPlan.id);

    // 1. Add OpenAI-compat provider WITHOUT specifying any model (optional!) + custom base URL
    const oaProvider = await app.ai.createProvider(1, {
      scope: 'public',
      name: 'Custom OpenRouter GW',
      adapter: 'openai_compat',
      baseUrl: 'https://gw-openai.example.com/custom/v1/',
      apiKey: 'oa-secret-key',
      priority: 10,
      maxRetries: 0,
    });
    expect(oaProvider.baseUrl).toBe('https://gw-openai.example.com/custom/v1');
    expect((await app.ai.getProviderForActor(1, oaProvider.id)).modelCount).toBe(0);

    // Verify encrypted key in DB & AAD isolation
    const rawKeyRow = await db.get<{ api_key_enc: string }>(
      'SELECT api_key_enc FROM ai_providers WHERE id = ?',
      [oaProvider.id],
    );
    expect(rawKeyRow?.api_key_enc).not.toContain('oa-secret-key');
    await expect(secretBox.decrypt(rawKeyRow!.api_key_enc, 'ai:channel:1')).rejects.toThrow();

    // 2. Paginated & Searchable Model Explorer over live remote /models
    const page1 = await app.ai.browseProviderModels(1, oaProvider.id, { page: 1, pageSize: 4 });
    expect(page1.fromCache).toBe(false);
    expect(page1.totalCatalog).toBe(10);
    expect(page1.page.items).toHaveLength(4);
    expect(page1.page.totalPages).toBe(3);
    expect(page1.families.some((f) => f.key === 'free' && f.count === 3)).toBe(true);

    // Second browse hits KV cache!
    const page2 = await app.ai.browseProviderModels(1, oaProvider.id, { page: 2, pageSize: 4 });
    expect(page2.fromCache).toBe(true);
    expect(page2.page.items).toHaveLength(4);

    // Family chip filter: Free models only
    const freeOnly = await app.ai.browseProviderModels(1, oaProvider.id, {
      family: 'free',
      page: 1,
      pageSize: 8,
    });
    expect(freeOnly.page.total).toBe(3);

    // Multi-token ranked search ("gpt mini")
    const searched = await app.ai.browseProviderModels(1, oaProvider.id, {
      query: 'gpt mini',
      page: 1,
      pageSize: 8,
    });
    expect(searched.page.total).toBe(1);
    expect(searched.page.items[0]!.id).toBe('openai/gpt-4o-mini');

    // One-tap toggle ON & OFF using stable catalogIndex
    const added = await app.ai.toggleCatalogModel(
      1,
      oaProvider.id,
      searched.page.items[0]!.catalogIndex,
    );
    expect(added.action).toBe('added');
    expect(added.modelId).toBe('openai/gpt-4o-mini');

    // 3. Add custom Anthropic base URL provider (without model), discover & enable via browse
    const anthProvider = await app.ai.createProvider(1, {
      scope: 'public',
      name: 'Custom Anthropic Proxy',
      adapter: 'anthropic',
      baseUrl: 'https://gw-anthropic.example.com/proxy/v1/messages',
      apiKey: 'anth-secret-key',
      priority: 20,
    });
    const anthBrowse = await app.ai.browseProviderModels(1, anthProvider.id, { page: 1 });
    expect(anthBrowse.totalCatalog).toBe(2);
    await app.ai.toggleCatalogModel(1, anthProvider.id, 0); // claude-sonnet-4-5

    // 4. Add custom Gemini base URL provider (without model), verify non-generative models filtered out, ping test!
    const gemProvider = await app.ai.createProvider(1, {
      scope: 'public',
      name: 'Custom Gemini Mirror',
      adapter: 'gemini',
      baseUrl: 'https://gw-gemini.example.com/mirror/v1beta/',
      apiKey: 'gem-secret-key',
      priority: 30,
    });
    const gemBrowse = await app.ai.browseProviderModels(1, gemProvider.id, { page: 1 });
    expect(gemBrowse.totalCatalog).toBe(1); // text-embedding-004 filtered out!
    const gemToggle = await app.ai.toggleCatalogModel(1, gemProvider.id, 0);
    const pingRes = await app.ai.testModel(1, gemToggle.model!.id);
    expect(pingRes.ok).toBe(true);
    expect(pingRes.replyPreview).toBe('OK from custom Gemini!');

    // 5. Circuit Breaker + Automatic Fallback:
    //    Make priority-10 OpenAI fail 3 times -> falls back to Anthropic AND opens OpenAI's circuit!
    openAiMode = 'fail500';
    for (let i = 0; i < 3; i++) {
      const fb = await app.ai.complete({
        operation: 'process',
        messages: [{ role: 'user', content: `Hello ${i}` }],
      });
      expect(fb.providerId).toBe(anthProvider.id);
      expect(fb.text).toBe('Hello from custom Anthropic base URL!');
    }
    const oaAfter3 = (await app.ai.getProviderForActor(1, oaProvider.id)).provider;
    expect(oaAfter3.circuitOpenUntil).toBeGreaterThan(clock.now());

    // 4th call while circuit is open MUST NOT hit OpenAI at all (attemptsUsed === 1 -> directly Anthropic!)
    const callsBefore = calls.length;
    const directFallback = await app.ai.complete({
      operation: 'process',
      messages: [{ role: 'user', content: 'Skip broken primary' }],
    });
    expect(directFallback.providerId).toBe(anthProvider.id);
    expect(directFallback.attemptsUsed).toBe(1);
    expect(calls.slice(callsBefore).every((c) => !c.url.includes('gw-openai'))).toBe(true);

    // Advance past 60s cooldown -> half-open probe succeeds and closes circuit!
    clock.advance(65);
    openAiMode = 'bad_json_once';
    const { data: repairedData } = await app.ai.completeJson<{ summary: string; score: number }>({
      operation: 'classify',
      messages: [{ role: 'user', content: 'Return JSON' }],
    });
    expect(repairedData).toEqual({ summary: 'Cleaned JSON', score: 88 });
    expect(
      (await app.ai.getProviderForActor(1, oaProvider.id)).provider.circuitOpenUntil,
    ).toBeNull();

    // 6. Private BYOK is FREE for ALL users (including Free plan) with strict channel -> public fallback priority:
    const freeChan = (await app.channels.registerChannel(10, -100100100)).channel;
    const proChan = (await app.channels.registerChannel(20, -100200200)).channel;
    const freeByok = await app.ai.createProvider(10, {
      scope: 'channel',
      channelId: freeChan.id,
      name: 'Free User BYOK',
      adapter: 'gemini',
      apiKey: 'free-user-key',
    });
    expect(freeByok.scope).toBe('channel');
    expect(freeByok.channelId).toBe(freeChan.id);

    const byok = await app.ai.createProvider(20, {
      scope: 'channel',
      channelId: proChan.id,
      name: 'My Pro Gemini',
      adapter: 'gemini',
      baseUrl: 'https://gw-gemini.example.com/mirror/v1beta',
      apiKey: 'gem-secret-key',
      initialModelId: 'gemini-2.5-flash',
    });
    const byokExec = await app.ai.complete({
      channelId: proChan.id,
      operation: 'qa',
      messages: [{ role: 'user', content: 'Use my private key!' }],
      enforceQuota: true,
    });
    expect(byokExec.providerId).toBe(byok.id);
    expect(byokExec.providerScope).toBe('channel');

    // 7. Health & Usage Report
    const report = await app.ai.getHealthReport(1);
    expect(report.providers).toHaveLength(3);
    expect(report.usage24h.totalRequests).toBeGreaterThanOrEqual(8);
    expect(report.usage24h.okRequests).toBeGreaterThanOrEqual(6);

    await db.close();
  });
});
