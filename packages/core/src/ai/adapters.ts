import { assertPublicHttpUrl } from '../ingestion/url-guard.js';
import type { HttpFetch, HttpResponseLike } from '../ports.js';
import {
  type AiAdapterKind,
  type AiCompletionRequest,
  type AiCompletionResult,
  AiProviderError,
  type RemoteModelInfo,
} from './types.js';

const MAX_AI_RESPONSE_BYTES = 4 * 1024 * 1024; // 4 MB
const ANTHROPIC_VERSION = '2023-06-01';

export interface AiAdapterCallContext {
  adapter: AiAdapterKind;
  baseUrl: string;
  apiKey: string | null;
  extraHeaders?: Record<string, string>;
  timeoutMs: number;
  allowPrivateUrls?: boolean;
}

/**
 * Normalize a user-supplied base URL for any adapter so common mistakes
 * (trailing slashes or accidentally pasting the full `/chat/completions`, `/messages`, or `/models` path)
 * work seamlessly across OpenAI-compatible proxies, Anthropic gateways, and Gemini mirrors.
 */
export function normalizeAiBaseUrl(
  adapter: AiAdapterKind,
  rawBaseUrl: string,
  allowPrivateUrls = false,
): string {
  const parsed = assertPublicHttpUrl(rawBaseUrl, { allowPrivate: allowPrivateUrls });
  let path = parsed.path.replace(/\/+$/, '');

  if (adapter === 'openai_compat') {
    path = path.replace(/\/chat\/completions$/i, '').replace(/\/models$/i, '');
  } else if (adapter === 'anthropic') {
    path = path.replace(/\/messages$/i, '').replace(/\/models$/i, '');
  } else if (adapter === 'gemini') {
    path = path.replace(/\/models(?:\/[^/]+)?$/i, '');
  }

  return `${parsed.origin}${path}`;
}

function buildBaseHeaders(ctx: AiAdapterCallContext, contentType?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'OpenGenerateBot/1.0',
  };
  if (contentType) headers['Content-Type'] = contentType;
  if (ctx.extraHeaders) {
    for (const [k, v] of Object.entries(ctx.extraHeaders)) {
      const key = k.trim();
      const val = v.replace(/[\r\n]+/g, ' ').trim();
      if (/^[A-Za-z0-9-]+$/.test(key) && val) {
        headers[key] = val;
      }
    }
  }
  return headers;
}

function classifyHttpFailure(status: number, bodyText: string): AiProviderError {
  const detail = extractErrorMessage(bodyText) || `HTTP ${status}`;
  if (status === 401 || status === 403) {
    return new AiProviderError(
      'auth',
      `Authentication failed (${status}): ${detail}`,
      status,
      false,
    );
  }
  if (status === 429) {
    return new AiProviderError('rate_limit', `Rate limited (429): ${detail}`, status, true);
  }
  if (status === 404) {
    return new AiProviderError(
      'not_found',
      `Endpoint or model not found (404): ${detail}`,
      status,
      false,
    );
  }
  if (status >= 500) {
    return new AiProviderError(
      'server',
      `Provider server error (${status}): ${detail}`,
      status,
      true,
    );
  }
  return new AiProviderError(
    'bad_request',
    `Request rejected (${status}): ${detail}`,
    status,
    false,
  );
}

function extractErrorMessage(bodyText: string): string {
  const trimmed = bodyText.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (parsed.error && typeof parsed.error === 'object') {
      const errObj = parsed.error as Record<string, unknown>;
      if (typeof errObj.message === 'string') return errObj.message.slice(0, 220);
    }
    if (typeof parsed.error === 'string') return parsed.error.slice(0, 220);
    if (typeof parsed.message === 'string') return parsed.message.slice(0, 220);
  } catch {
    // plain text fallback
  }
  return trimmed.slice(0, 220);
}

async function safeHttpCall(
  httpFetch: HttpFetch,
  url: string,
  init: {
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body?: string;
    timeoutMs: number;
  },
  allowPrivateUrls?: boolean,
): Promise<HttpResponseLike> {
  assertPublicHttpUrl(url, { allowPrivate: allowPrivateUrls });
  try {
    return await httpFetch(url, {
      method: init.method,
      headers: init.headers,
      body: init.body,
      timeoutMs: init.timeoutMs,
      maxBytes: MAX_AI_RESPONSE_BYTES,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isTimeout = /timeout|abort/i.test(msg);
    throw new AiProviderError(
      isTimeout ? 'timeout' : 'network',
      isTimeout ? `AI request timed out after ${init.timeoutMs}ms` : `Network error: ${msg}`,
      undefined,
      true,
    );
  }
}

// ---------------------------------------------------------------------------
// Live Completion Execution (OpenAI-Compatible, Anthropic, Google Gemini)
// ---------------------------------------------------------------------------

export async function runAdapterCompletion(
  httpFetch: HttpFetch,
  ctx: AiAdapterCallContext,
  req: AiCompletionRequest,
): Promise<AiCompletionResult> {
  const started = Date.now();
  const base = normalizeAiBaseUrl(ctx.adapter, ctx.baseUrl, ctx.allowPrivateUrls);
  const timeoutMs = req.timeoutMs ?? ctx.timeoutMs;

  switch (ctx.adapter) {
    case 'openai_compat':
      return runOpenAiCompat(httpFetch, ctx, base, req, timeoutMs, started);
    case 'anthropic':
      return runAnthropic(httpFetch, ctx, base, req, timeoutMs, started);
    case 'gemini':
      return runGemini(httpFetch, ctx, base, req, timeoutMs, started);
  }
}

async function runOpenAiCompat(
  httpFetch: HttpFetch,
  ctx: AiAdapterCallContext,
  baseUrl: string,
  req: AiCompletionRequest,
  timeoutMs: number,
  started: number,
): Promise<AiCompletionResult> {
  const headers = buildBaseHeaders(ctx, 'application/json');
  if (ctx.apiKey) headers.Authorization = `Bearer ${ctx.apiKey}`;

  const messages: Array<{ role: string; content: string }> = [];
  if (req.systemPrompt) messages.push({ role: 'system', content: req.systemPrompt });
  for (const m of req.messages) messages.push({ role: m.role, content: m.content });

  const payload: Record<string, unknown> = {
    model: req.model,
    messages,
  };
  if (req.temperature !== undefined) payload.temperature = req.temperature;
  if (req.maxTokens !== undefined) payload.max_tokens = req.maxTokens;
  if (req.jsonMode) payload.response_format = { type: 'json_object' };

  const res = await safeHttpCall(
    httpFetch,
    `${baseUrl}/chat/completions`,
    { method: 'POST', headers, body: JSON.stringify(payload), timeoutMs },
    ctx.allowPrivateUrls,
  );
  const raw = await res.text();
  if (!res.ok) throw classifyHttpFailure(res.status, raw);

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new AiProviderError(
      'invalid_output',
      'Provider returned malformed JSON.',
      res.status,
      true,
    );
  }

  const choices = Array.isArray(data.choices) ? data.choices : [];
  const first = choices[0] as Record<string, unknown> | undefined;
  const msgObj = first?.message as Record<string, unknown> | undefined;
  const content = extractOpenAiText(msgObj?.content);
  if (!content) {
    throw new AiProviderError(
      'invalid_output',
      'Provider returned empty completion.',
      res.status,
      true,
    );
  }

  const usage = (data.usage ?? {}) as Record<string, unknown>;
  return {
    text: content,
    model: typeof data.model === 'string' ? data.model : req.model,
    promptTokens: toInt(usage.prompt_tokens),
    completionTokens: toInt(usage.completion_tokens),
    finishReason: typeof first?.finish_reason === 'string' ? first.finish_reason : null,
    latencyMs: Math.max(1, Date.now() - started),
  };
}

function extractOpenAiText(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        part && typeof part === 'object' && 'text' in part && typeof part.text === 'string'
          ? part.text
          : '',
      )
      .join('')
      .trim();
  }
  return '';
}

async function runAnthropic(
  httpFetch: HttpFetch,
  ctx: AiAdapterCallContext,
  baseUrl: string,
  req: AiCompletionRequest,
  timeoutMs: number,
  started: number,
): Promise<AiCompletionResult> {
  const headers = buildBaseHeaders(ctx, 'application/json');
  headers['anthropic-version'] = headers['anthropic-version'] ?? ANTHROPIC_VERSION;
  if (ctx.apiKey) headers['x-api-key'] = ctx.apiKey;

  const systemParts: string[] = [];
  if (req.systemPrompt) systemParts.push(req.systemPrompt);
  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const m of req.messages) {
    if (m.role === 'system') systemParts.push(m.content);
    else messages.push({ role: m.role, content: m.content });
  }
  if (req.jsonMode) {
    systemParts.push('Respond strictly with a single valid JSON object and no surrounding prose.');
  }

  const payload: Record<string, unknown> = {
    model: req.model,
    max_tokens: req.maxTokens ?? 1024,
    messages,
  };
  if (systemParts.length > 0) payload.system = systemParts.join('\n\n');
  if (req.temperature !== undefined) payload.temperature = req.temperature;

  const res = await safeHttpCall(
    httpFetch,
    `${baseUrl}/messages`,
    { method: 'POST', headers, body: JSON.stringify(payload), timeoutMs },
    ctx.allowPrivateUrls,
  );
  const raw = await res.text();
  if (!res.ok) throw classifyHttpFailure(res.status, raw);

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new AiProviderError(
      'invalid_output',
      'Anthropic returned malformed JSON.',
      res.status,
      true,
    );
  }

  const blocks = Array.isArray(data.content) ? data.content : [];
  const text = blocks
    .filter((b): b is { type: string; text: string } =>
      Boolean(
        b &&
          typeof b === 'object' &&
          'text' in b &&
          typeof (b as { text: unknown }).text === 'string',
      ),
    )
    .map((b) => b.text)
    .join('')
    .trim();

  if (!text) {
    throw new AiProviderError(
      'invalid_output',
      'Anthropic returned empty content.',
      res.status,
      true,
    );
  }

  const usage = (data.usage ?? {}) as Record<string, unknown>;
  return {
    text,
    model: typeof data.model === 'string' ? data.model : req.model,
    promptTokens: toInt(usage.input_tokens),
    completionTokens: toInt(usage.output_tokens),
    finishReason: typeof data.stop_reason === 'string' ? data.stop_reason : null,
    latencyMs: Math.max(1, Date.now() - started),
  };
}

async function runGemini(
  httpFetch: HttpFetch,
  ctx: AiAdapterCallContext,
  baseUrl: string,
  req: AiCompletionRequest,
  timeoutMs: number,
  started: number,
): Promise<AiCompletionResult> {
  const headers = buildBaseHeaders(ctx, 'application/json');
  // Send API key via header (never query string) so it never leaks in URL logs or proxies.
  if (ctx.apiKey) headers['x-goog-api-key'] = ctx.apiKey;

  const systemParts: string[] = [];
  if (req.systemPrompt) systemParts.push(req.systemPrompt);
  const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
  for (const m of req.messages) {
    if (m.role === 'system') systemParts.push(m.content);
    else {
      contents.push({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      });
    }
  }

  const generationConfig: Record<string, unknown> = {};
  if (req.temperature !== undefined) generationConfig.temperature = req.temperature;
  if (req.maxTokens !== undefined) generationConfig.maxOutputTokens = req.maxTokens;
  if (req.jsonMode) generationConfig.responseMimeType = 'application/json';

  const payload: Record<string, unknown> = { contents };
  if (systemParts.length > 0) {
    payload.systemInstruction = { parts: [{ text: systemParts.join('\n\n') }] };
  }
  if (Object.keys(generationConfig).length > 0) {
    payload.generationConfig = generationConfig;
  }

  const modelSlug = req.model.replace(/^models\//, '');
  const url = `${baseUrl}/models/${encodeURIComponent(modelSlug)}:generateContent`;
  const res = await safeHttpCall(
    httpFetch,
    url,
    { method: 'POST', headers, body: JSON.stringify(payload), timeoutMs },
    ctx.allowPrivateUrls,
  );
  const raw = await res.text();
  if (!res.ok) throw classifyHttpFailure(res.status, raw);

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new AiProviderError(
      'invalid_output',
      'Gemini returned malformed JSON.',
      res.status,
      true,
    );
  }

  const candidates = Array.isArray(data.candidates) ? data.candidates : [];
  const first = candidates[0] as Record<string, unknown> | undefined;
  const contentObj = first?.content as Record<string, unknown> | undefined;
  const parts = Array.isArray(contentObj?.parts) ? contentObj.parts : [];
  const text = parts
    .map((p) =>
      p && typeof p === 'object' && 'text' in p && typeof (p as { text: unknown }).text === 'string'
        ? (p as { text: string }).text
        : '',
    )
    .join('')
    .trim();

  if (!text) {
    throw new AiProviderError(
      'invalid_output',
      'Gemini returned empty candidate text.',
      res.status,
      true,
    );
  }

  const meta = (data.usageMetadata ?? {}) as Record<string, unknown>;
  return {
    text,
    model: modelSlug,
    promptTokens: toInt(meta.promptTokenCount),
    completionTokens: toInt(meta.candidatesTokenCount),
    finishReason: typeof first?.finishReason === 'string' ? first.finishReason : null,
    latencyMs: Math.max(1, Date.now() - started),
  };
}

// ---------------------------------------------------------------------------
// Live Remote Model Catalog Discovery (`GET /models` across ALL 3 Adapters!)
// ---------------------------------------------------------------------------

export async function listAdapterModels(
  httpFetch: HttpFetch,
  ctx: AiAdapterCallContext,
): Promise<RemoteModelInfo[]> {
  const base = normalizeAiBaseUrl(ctx.adapter, ctx.baseUrl, ctx.allowPrivateUrls);

  switch (ctx.adapter) {
    case 'openai_compat':
      return listOpenAiCompatModels(httpFetch, ctx, base);
    case 'anthropic':
      return listAnthropicModels(httpFetch, ctx, base);
    case 'gemini':
      return listGeminiModels(httpFetch, ctx, base);
  }
}

async function listOpenAiCompatModels(
  httpFetch: HttpFetch,
  ctx: AiAdapterCallContext,
  baseUrl: string,
): Promise<RemoteModelInfo[]> {
  const headers = buildBaseHeaders(ctx);
  if (ctx.apiKey) headers.Authorization = `Bearer ${ctx.apiKey}`;

  const res = await safeHttpCall(
    httpFetch,
    `${baseUrl}/models`,
    { method: 'GET', headers, timeoutMs: Math.min(ctx.timeoutMs, 20_000) },
    ctx.allowPrivateUrls,
  );
  const raw = await res.text();
  if (!res.ok) throw classifyHttpFailure(res.status, raw);

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AiProviderError(
      'invalid_output',
      'Models endpoint returned invalid JSON.',
      res.status,
    );
  }

  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { data?: unknown }).data)
      ? (parsed as { data: unknown[] }).data
      : parsed &&
          typeof parsed === 'object' &&
          Array.isArray((parsed as { models?: unknown }).models)
        ? (parsed as { models: unknown[] }).models
        : [];

  const models: RemoteModelInfo[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id =
      typeof rec.id === 'string'
        ? rec.id.trim()
        : typeof rec.name === 'string'
          ? rec.name.trim()
          : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const displayName =
      typeof rec.name === 'string' && rec.name.trim()
        ? rec.name.trim()
        : typeof rec.display_name === 'string' && rec.display_name.trim()
          ? rec.display_name.trim()
          : id;
    const ownedBy =
      typeof rec.owned_by === 'string' && rec.owned_by.trim()
        ? rec.owned_by.trim()
        : id.includes('/')
          ? id.split('/')[0]!
          : null;
    const ctxWin =
      toOptionalInt(rec.context_length) ??
      toOptionalInt(rec.context_window) ??
      toOptionalInt((rec.top_provider as Record<string, unknown> | undefined)?.context_length);
    const maxOut = toOptionalInt(
      (rec.top_provider as Record<string, unknown> | undefined)?.max_completion_tokens,
    );
    const pricing = rec.pricing as Record<string, unknown> | undefined;
    const isFree =
      id.endsWith(':free') ||
      (pricing !== undefined && Number(pricing.prompt) === 0 && Number(pricing.completion) === 0);

    models.push({
      id,
      displayName: displayName.slice(0, 120),
      ownedBy,
      contextWindow: ctxWin,
      maxOutputTokens: maxOut,
      isFree,
    });
  }

  models.sort((a, b) => a.id.localeCompare(b.id));
  return models;
}

async function listAnthropicModels(
  httpFetch: HttpFetch,
  ctx: AiAdapterCallContext,
  baseUrl: string,
): Promise<RemoteModelInfo[]> {
  const headers = buildBaseHeaders(ctx);
  headers['anthropic-version'] = headers['anthropic-version'] ?? ANTHROPIC_VERSION;
  if (ctx.apiKey) headers['x-api-key'] = ctx.apiKey;

  const res = await safeHttpCall(
    httpFetch,
    `${baseUrl}/models?limit=100`,
    { method: 'GET', headers, timeoutMs: Math.min(ctx.timeoutMs, 20_000) },
    ctx.allowPrivateUrls,
  );
  const raw = await res.text();
  if (!res.ok) throw classifyHttpFailure(res.status, raw);

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new AiProviderError(
      'invalid_output',
      'Anthropic models endpoint returned invalid JSON.',
      res.status,
    );
  }

  const list = Array.isArray(parsed.data) ? parsed.data : [];
  const models: RemoteModelInfo[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const displayName =
      typeof rec.display_name === 'string' && rec.display_name.trim()
        ? rec.display_name.trim()
        : id;
    models.push({
      id,
      displayName: displayName.slice(0, 120),
      ownedBy: 'anthropic',
      contextWindow: toOptionalInt(rec.max_input_tokens) ?? 200_000,
      maxOutputTokens: toOptionalInt(rec.max_tokens),
      isFree: false,
    });
  }
  return models;
}

async function listGeminiModels(
  httpFetch: HttpFetch,
  ctx: AiAdapterCallContext,
  baseUrl: string,
): Promise<RemoteModelInfo[]> {
  const headers = buildBaseHeaders(ctx);
  if (ctx.apiKey) headers['x-goog-api-key'] = ctx.apiKey;

  const res = await safeHttpCall(
    httpFetch,
    `${baseUrl}/models?pageSize=200`,
    { method: 'GET', headers, timeoutMs: Math.min(ctx.timeoutMs, 20_000) },
    ctx.allowPrivateUrls,
  );
  const raw = await res.text();
  if (!res.ok) throw classifyHttpFailure(res.status, raw);

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new AiProviderError(
      'invalid_output',
      'Gemini models endpoint returned invalid JSON.',
      res.status,
    );
  }

  const list = Array.isArray(parsed.models) ? parsed.models : [];
  const models: RemoteModelInfo[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    // Filter to generative models when supportedGenerationMethods is reported
    if (Array.isArray(rec.supportedGenerationMethods)) {
      const methods = rec.supportedGenerationMethods as unknown[];
      if (!methods.includes('generateContent')) continue;
    }
    const rawName = typeof rec.name === 'string' ? rec.name.trim() : '';
    const id = rawName.replace(/^models\//, '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const displayName =
      typeof rec.displayName === 'string' && rec.displayName.trim() ? rec.displayName.trim() : id;
    models.push({
      id,
      displayName: displayName.slice(0, 120),
      ownedBy: 'google',
      contextWindow: toOptionalInt(rec.inputTokenLimit),
      maxOutputTokens: toOptionalInt(rec.outputTokenLimit),
      isFree: false,
    });
  }
  return models;
}

function toInt(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
}

function toOptionalInt(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}
