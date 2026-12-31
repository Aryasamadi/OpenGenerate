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

const KNOWN_V1_OPENAI_HOSTS = new Set([
  'api.openai.com',
  'api.deepseek.com',
  'api.avalai.ir',
  'api.gapgpt.app',
  'api.x.ai',
  'api.mistral.ai',
  'api.together.xyz',
  'api.fireworks.ai',
  'api.perplexity.ai',
  'api.siliconflow.cn',
  'api.cerebras.ai',
]);

/**
 * Normalize a user-supplied base URL for any adapter so common mistakes
 * (trailing slashes, missing `/v1` on known hosts, or accidentally pasting `/chat/completions`,
 * `/messages`, `/models`, or `:generateContent`) work seamlessly across gateways & mirrors.
 */
export function normalizeAiBaseUrl(
  adapter: AiAdapterKind,
  rawBaseUrl: string,
  allowPrivateUrls = false,
): string {
  const parsed = assertPublicHttpUrl(rawBaseUrl, { allowPrivate: allowPrivateUrls });
  let path = parsed.path.replace(/\/+$/, '');
  const host = parsed.host.toLowerCase();

  if (adapter === 'openai_compat') {
    path = path
      .replace(/\/chat\/completions$/i, '')
      .replace(/\/completions$/i, '')
      .replace(/\/models$/i, '');
    if (host === 'openrouter.ai') {
      if (!path) path = '/api/v1';
      else if (path === '/api') path = '/api/v1';
    } else if (host === 'api.groq.com') {
      if (!path) path = '/openai/v1';
      else if (path === '/openai') path = '/openai/v1';
    } else if (!path && KNOWN_V1_OPENAI_HOSTS.has(host)) {
      path = '/v1';
    }
  } else if (adapter === 'anthropic') {
    path = path.replace(/\/messages$/i, '').replace(/\/models$/i, '');
    if (!path && host === 'api.anthropic.com') {
      path = '/v1';
    }
  } else if (adapter === 'gemini') {
    path = path.replace(/\/models(?:\/[^/]+)?(?::[A-Za-z]+)?$/i, '');
    if (!path && host === 'generativelanguage.googleapis.com') {
      path = '/v1beta';
    }
  }

  return `${parsed.origin}${path}`;
}

function buildBaseHeaders(ctx: AiAdapterCallContext, contentType?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'OpenGenerateBot/1.0',
  };
  if (contentType) headers['Content-Type'] = contentType;
  if (ctx.baseUrl.toLowerCase().includes('openrouter.ai')) {
    headers['HTTP-Referer'] = 'https://opengenerate.app';
    headers['X-Title'] = 'OpenGenerate';
  }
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

function redactInlineSecrets(text: string): string {
  return text
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{10,}/gi, '$1[REDACTED]')
    .replace(/\b(?:sk|AIza)[A-Za-z0-9_-]{14,}\b/g, '[REDACTED]');
}

function classifyHttpFailure(status: number, bodyText: string): AiProviderError {
  const detail = redactInlineSecrets(extractErrorMessage(bodyText) || `HTTP ${status}`);
  if (status === 401 || status === 403) {
    return new AiProviderError('auth', `HTTP ${status}: ${detail}`, status, false);
  }
  if (status === 402 || status === 429) {
    return new AiProviderError('rate_limit', `HTTP ${status}: ${detail}`, status, status === 429);
  }
  if (status === 404) {
    return new AiProviderError('not_found', `HTTP 404: ${detail}`, status, false);
  }
  if (status >= 500) {
    return new AiProviderError('server', `HTTP ${status}: ${detail}`, status, true);
  }
  return new AiProviderError('bad_request', `HTTP ${status}: ${detail}`, status, false);
}

/** Detect `{ error: ... }` payloads returned inside HTTP 200 responses (common on proxies & OpenRouter). */
function classifyEmbeddedError(data: unknown, httpStatus: number): AiProviderError | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const rec = data as Record<string, unknown>;
  if (!rec.error) return null;

  let code = httpStatus;
  let message = '';
  if (typeof rec.error === 'string') {
    message = rec.error;
  } else if (typeof rec.error === 'object') {
    const errObj = rec.error as Record<string, unknown>;
    if (typeof errObj.code === 'number' && errObj.code >= 400 && errObj.code < 600) {
      code = errObj.code;
    } else if (typeof errObj.status === 'number' && errObj.status >= 400 && errObj.status < 600) {
      code = errObj.status;
    }
    const rawMeta = (errObj.metadata as Record<string, unknown> | undefined)?.raw;
    const baseMsg = typeof errObj.message === 'string' ? errObj.message : '';
    const extraRaw = typeof rawMeta === 'string' ? rawMeta : '';
    message =
      baseMsg && extraRaw && !baseMsg.includes(extraRaw)
        ? `${baseMsg} (${extraRaw})`
        : baseMsg || extraRaw || JSON.stringify(errObj);
  }
  const effectiveStatus = code >= 400 && code < 600 ? code : 502;
  return classifyHttpFailure(effectiveStatus, message || 'Provider returned an error object.');
}

function extractErrorMessage(bodyText: string): string {
  const trimmed = bodyText.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (parsed.error && typeof parsed.error === 'object') {
      const errObj = parsed.error as Record<string, unknown>;
      const rawMeta = (errObj.metadata as Record<string, unknown> | undefined)?.raw;
      if (typeof errObj.message === 'string' && errObj.message.trim()) {
        const extra = typeof rawMeta === 'string' && rawMeta.trim() ? ` — ${rawMeta.trim()}` : '';
        return `${errObj.message.trim()}${extra}`.slice(0, 260);
      }
      if (typeof errObj.type === 'string' && errObj.type.trim()) {
        return errObj.type.trim().slice(0, 220);
      }
    }
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      return parsed.error.trim().slice(0, 240);
    }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return parsed.message.trim().slice(0, 240);
    }
    if (typeof parsed.detail === 'string' && parsed.detail.trim()) {
      return parsed.detail.trim().slice(0, 240);
    }
    if (Array.isArray(parsed.errors) && parsed.errors[0] && typeof parsed.errors[0] === 'object') {
      const first = parsed.errors[0] as Record<string, unknown>;
      if (typeof first.message === 'string' && first.message.trim()) {
        return first.message.trim().slice(0, 240);
      }
    }
  } catch {
    // HTML or plain-text fallback
  }
  if (/^<!doctype\s+html|^<html\b/i.test(trimmed)) {
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(trimmed);
    const title = titleMatch?.[1]?.replace(/\s+/g, ' ').trim();
    return title ? `${title.slice(0, 160)} (HTML error page)` : 'HTML error page returned by host';
  }
  return trimmed.replace(/\s+/g, ' ').slice(0, 240);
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
    const msg = redactInlineSecrets(err instanceof Error ? err.message : String(err));
    const isTimeout = /timeout|abort|timed out/i.test(msg);
    throw new AiProviderError(
      isTimeout ? 'timeout' : 'network',
      isTimeout ? `Request timed out after ${init.timeoutMs}ms` : `Network error: ${msg}`,
      undefined,
      true,
    );
  }
}

function shouldTryV1Fallback(baseUrl: string): boolean {
  return !/\/v\d+(?:[a-z]+)?(?:$|\/)/i.test(baseUrl) && !/\/openai$/i.test(baseUrl);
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
    stream: false,
  };
  if (req.temperature !== undefined) payload.temperature = req.temperature;
  if (req.maxTokens !== undefined) payload.max_tokens = req.maxTokens;
  if (req.jsonMode) payload.response_format = { type: 'json_object' };

  let endpoint = `${baseUrl}/chat/completions`;
  let triedV1Fallback = false;
  let jsonModeFallback = false;
  let res: HttpResponseLike;
  let raw = '';

  // Allow up to 4 self-healing compatibility adjustments (response_format, max_completion_tokens,
  // temperature, system-role folding, or missing /v1 suffix) within a single completion attempt.
  for (let compatTry = 0; compatTry < 5; compatTry++) {
    res = await safeHttpCall(
      httpFetch,
      endpoint,
      { method: 'POST', headers, body: JSON.stringify(payload), timeoutMs },
      ctx.allowPrivateUrls,
    );
    raw = await res.text();
    if (res.ok) break;

    const lowerErr = extractErrorMessage(raw).toLowerCase();

    // 1. Custom base URL missing `/v1` segment -> auto-try `/v1/chat/completions` on 404
    if (res.status === 404 && !triedV1Fallback && shouldTryV1Fallback(baseUrl)) {
      triedV1Fallback = true;
      endpoint = `${baseUrl}/v1/chat/completions`;
      continue;
    }

    // 2. Self-heal common HTTP 400/422 parameter incompatibilities across models & proxies
    if (res.status === 400 || res.status === 422) {
      let mutated = false;

      if (
        payload.response_format !== undefined &&
        /response_format|json_object|json_mode|structured|json schema|not supported|unsupported|invalid.*format/i.test(
          lowerErr,
        )
      ) {
        delete payload.response_format;
        jsonModeFallback = true;
        mutated = true;
      }

      if (
        payload.max_tokens !== undefined &&
        /max_completion_tokens|use ['"`]?max_completion_tokens|max_tokens.*not supported|unsupported parameter.*max_tokens/i.test(
          lowerErr,
        )
      ) {
        payload.max_completion_tokens = payload.max_tokens;
        delete payload.max_tokens;
        mutated = true;
      }

      if (
        payload.temperature !== undefined &&
        /temperature|does not support.*temperature|only the default.*1.*supported/i.test(lowerErr)
      ) {
        delete payload.temperature;
        mutated = true;
      }

      if (
        Array.isArray(payload.messages) &&
        (payload.messages[0] as { role?: string } | undefined)?.role === 'system' &&
        /system.*not supported|developer instruction|system.*role|invalid role.*system/i.test(
          lowerErr,
        )
      ) {
        const curMsgs = payload.messages as Array<{ role: string; content: string }>;
        const sysText = curMsgs[0]!.content;
        const rest = curMsgs.slice(1);
        if (rest.length > 0 && rest[0]!.role === 'user') {
          rest[0] = { role: 'user', content: `${sysText}\n\n${rest[0]!.content}` };
        } else {
          rest.unshift({ role: 'user', content: sysText });
        }
        payload.messages = rest;
        mutated = true;
      }

      // Some gateways reject `stream: false` explicitly
      if (payload.stream !== undefined && /stream.*not supported|unknown.*stream/i.test(lowerErr)) {
        delete payload.stream;
        mutated = true;
      }

      if (mutated) continue;
    }

    throw classifyHttpFailure(res.status, raw);
  }

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    const snippet = extractErrorMessage(raw).slice(0, 120);
    throw new AiProviderError(
      'invalid_output',
      `HTTP ${res!.status}: Provider returned non-JSON response (${snippet || 'empty body'}).`,
      res!.status,
      true,
    );
  }

  const embeddedErr = classifyEmbeddedError(data, res!.status);
  if (embeddedErr) throw embeddedErr;

  const choices = Array.isArray(data.choices) ? data.choices : [];
  const first = choices[0] as Record<string, unknown> | undefined;
  const msgObj = first?.message as Record<string, unknown> | undefined;
  const content =
    extractOpenAiText(msgObj?.content) ||
    (typeof first?.text === 'string' ? first.text.trim() : '');
  const finishReason = typeof first?.finish_reason === 'string' ? first.finish_reason : null;

  if (!content) {
    const hasReasoning =
      typeof msgObj?.reasoning_content === 'string' || typeof msgObj?.reasoning === 'string';
    if (finishReason === 'length' || hasReasoning) {
      throw new AiProviderError(
        'invalid_output',
        `Model exhausted output token limit (finish_reason=${finishReason ?? 'length'}) before producing final text.`,
        res!.status,
        true,
      );
    }
    throw new AiProviderError(
      'invalid_output',
      `Provider returned empty completion (finish_reason=${finishReason ?? 'none'}).`,
      res!.status,
      true,
    );
  }

  const usage = (data.usage ?? {}) as Record<string, unknown>;
  return {
    text: content,
    model: typeof data.model === 'string' ? data.model : req.model,
    promptTokens: toInt(usage.prompt_tokens),
    completionTokens: toInt(usage.completion_tokens),
    finishReason,
    latencyMs: Math.max(1, Date.now() - started),
    jsonModeFallback: jsonModeFallback || undefined,
  };
}

function extractOpenAiText(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object') {
          const rec = part as Record<string, unknown>;
          if (rec.type === 'thinking' || rec.type === 'reasoning') return '';
          if (typeof rec.text === 'string') return rec.text;
        }
        return '';
      })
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
    if (m.role === 'system') {
      systemParts.push(m.content);
    } else {
      const prev = messages[messages.length - 1];
      if (prev && prev.role === m.role) {
        prev.content = `${prev.content}\n\n${m.content}`;
      } else {
        messages.push({ role: m.role, content: m.content });
      }
    }
  }
  if (messages.length === 0 || messages[0]!.role !== 'user') {
    messages.unshift({ role: 'user', content: 'Continue.' });
  }
  if (req.jsonMode) {
    systemParts.push('Respond strictly with a single valid JSON object and no surrounding prose.');
  }

  const payload: Record<string, unknown> = {
    model: req.model,
    max_tokens: req.maxTokens ?? 2048,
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
    const snippet = extractErrorMessage(raw).slice(0, 120);
    throw new AiProviderError(
      'invalid_output',
      `HTTP ${res.status}: Anthropic returned non-JSON response (${snippet || 'empty body'}).`,
      res.status,
      true,
    );
  }

  const embeddedErr = classifyEmbeddedError(data, res.status);
  if (embeddedErr) throw embeddedErr;

  const blocks = Array.isArray(data.content) ? data.content : [];
  const text = blocks
    .filter((b): b is { type?: string; text: string } =>
      Boolean(
        b &&
          typeof b === 'object' &&
          (b as { type?: unknown }).type !== 'thinking' &&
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
      `Anthropic returned empty content (stop_reason=${typeof data.stop_reason === 'string' ? data.stop_reason : 'none'}).`,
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
  if (contents.length === 0) {
    contents.push({ role: 'user', parts: [{ text: 'Continue.' }] });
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

  let jsonModeFallback = false;
  let res: HttpResponseLike;
  let raw = '';

  for (let compatTry = 0; compatTry < 3; compatTry++) {
    res = await safeHttpCall(
      httpFetch,
      url,
      { method: 'POST', headers, body: JSON.stringify(payload), timeoutMs },
      ctx.allowPrivateUrls,
    );
    raw = await res.text();
    if (res.ok) break;

    if (res.status === 400) {
      const lowerErr = extractErrorMessage(raw).toLowerCase();
      let mutated = false;
      if (
        generationConfig.responseMimeType !== undefined &&
        /response_mime_type|responsemimetype|json|mime|not supported/i.test(lowerErr)
      ) {
        delete generationConfig.responseMimeType;
        jsonModeFallback = true;
        mutated = true;
      }
      if (
        payload.systemInstruction !== undefined &&
        /system_instruction|systeminstruction|developer instruction/i.test(lowerErr)
      ) {
        delete payload.systemInstruction;
        const firstUser = contents.find((c) => c.role === 'user');
        if (firstUser) {
          firstUser.parts = [
            { text: `${systemParts.join('\n\n')}\n\n${firstUser.parts[0]!.text}` },
          ];
        }
        mutated = true;
      }
      if (mutated) continue;
    }

    throw classifyHttpFailure(res.status, raw);
  }

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    const snippet = extractErrorMessage(raw).slice(0, 120);
    throw new AiProviderError(
      'invalid_output',
      `HTTP ${res!.status}: Gemini returned non-JSON response (${snippet || 'empty body'}).`,
      res!.status,
      true,
    );
  }

  const embeddedErr = classifyEmbeddedError(data, res!.status);
  if (embeddedErr) throw embeddedErr;

  const candidates = Array.isArray(data.candidates) ? data.candidates : [];
  const first = candidates[0] as Record<string, unknown> | undefined;
  const contentObj = first?.content as Record<string, unknown> | undefined;
  const parts = Array.isArray(contentObj?.parts) ? contentObj.parts : [];
  const text = parts
    .filter((p) => !(p && typeof p === 'object' && (p as { thought?: unknown }).thought === true))
    .map((p) =>
      p && typeof p === 'object' && 'text' in p && typeof (p as { text: unknown }).text === 'string'
        ? (p as { text: string }).text
        : '',
    )
    .join('')
    .trim();

  const finishReason = typeof first?.finishReason === 'string' ? first.finishReason : null;
  if (!text) {
    const blockReason = (data.promptFeedback as Record<string, unknown> | undefined)?.blockReason;
    const detail = blockReason
      ? `blockReason=${String(blockReason)}`
      : finishReason
        ? `finishReason=${finishReason}`
        : 'no candidate text';
    throw new AiProviderError(
      'invalid_output',
      `Gemini returned empty output (${detail}).`,
      res!.status,
      true,
    );
  }

  const meta = (data.usageMetadata ?? {}) as Record<string, unknown>;
  return {
    text,
    model: modelSlug,
    promptTokens: toInt(meta.promptTokenCount),
    completionTokens: toInt(meta.candidatesTokenCount),
    finishReason,
    latencyMs: Math.max(1, Date.now() - started),
    jsonModeFallback: jsonModeFallback || undefined,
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

  let res = await safeHttpCall(
    httpFetch,
    `${baseUrl}/models`,
    { method: 'GET', headers, timeoutMs: Math.min(ctx.timeoutMs, 20_000) },
    ctx.allowPrivateUrls,
  );
  let raw = await res.text();

  // Auto-try `/v1/models` on 404 when custom proxy URL omitted `/v1`
  if (res.status === 404 && shouldTryV1Fallback(baseUrl)) {
    const retryRes = await safeHttpCall(
      httpFetch,
      `${baseUrl}/v1/models`,
      { method: 'GET', headers, timeoutMs: Math.min(ctx.timeoutMs, 20_000) },
      ctx.allowPrivateUrls,
    );
    const retryRaw = await retryRes.text();
    if (retryRes.ok || retryRes.status !== 404) {
      res = retryRes;
      raw = retryRaw;
    }
  }

  if (!res.ok) throw classifyHttpFailure(res.status, raw);

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    const snippet = extractErrorMessage(raw).slice(0, 120);
    throw new AiProviderError(
      'invalid_output',
      `HTTP ${res.status}: Models endpoint returned non-JSON (${snippet || 'empty body'}).`,
      res.status,
    );
  }

  const embeddedErr = classifyEmbeddedError(parsed, res.status);
  if (embeddedErr) throw embeddedErr;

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
