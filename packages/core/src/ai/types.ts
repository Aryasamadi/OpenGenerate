export type AiAdapterKind = 'openai_compat' | 'anthropic' | 'gemini';
export type AiProviderScope = 'public' | 'channel';
export type AiModelRole = 'default' | 'fast' | 'quality' | 'qa';
export type AiOperationKind = 'test' | 'process' | 'summarize' | 'classify' | 'qa';
export type AiUsageStatus = 'ok' | 'error' | 'invalid_output' | 'timeout';

export interface AiProviderPreset {
  code: string;
  label: string;
  adapter: AiAdapterKind;
  defaultBaseUrl: string;
  /** True when user is prompted to type a custom base URL before API key. */
  askBaseUrl: boolean;
}

export const AI_PROVIDER_PRESETS: readonly AiProviderPreset[] = [
  {
    code: 'oa',
    label: 'OpenAI',
    adapter: 'openai_compat',
    defaultBaseUrl: 'https://api.openai.com/v1',
    askBaseUrl: false,
  },
  {
    code: 'or',
    label: 'OpenRouter',
    adapter: 'openai_compat',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    askBaseUrl: false,
  },
  {
    code: 'ds',
    label: 'DeepSeek',
    adapter: 'openai_compat',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    askBaseUrl: false,
  },
  {
    code: 'gq',
    label: 'Groq',
    adapter: 'openai_compat',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    askBaseUrl: false,
  },
  {
    code: 'an',
    label: 'Anthropic',
    adapter: 'anthropic',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    askBaseUrl: false,
  },
  {
    code: 'gm',
    label: 'Google Gemini',
    adapter: 'gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    askBaseUrl: false,
  },
  {
    code: 'co',
    label: 'Custom OpenAI-Compat',
    adapter: 'openai_compat',
    defaultBaseUrl: 'https://api.openai.com/v1',
    askBaseUrl: true,
  },
  {
    code: 'ca',
    label: 'Custom Anthropic URL',
    adapter: 'anthropic',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    askBaseUrl: true,
  },
  {
    code: 'cg',
    label: 'Custom Gemini URL',
    adapter: 'gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    askBaseUrl: true,
  },
] as const;

export function getPresetByCode(code: string | undefined): AiProviderPreset | null {
  if (!code) return null;
  return AI_PROVIDER_PRESETS.find((p) => p.code === code) ?? null;
}

export function defaultBaseUrlForAdapter(adapter: AiAdapterKind): string {
  switch (adapter) {
    case 'openai_compat':
      return 'https://api.openai.com/v1';
    case 'anthropic':
      return 'https://api.anthropic.com/v1';
    case 'gemini':
      return 'https://generativelanguage.googleapis.com/v1beta';
  }
}

/**
 * Automatically infer the API protocol from a Base URL so ordinary users never have to
 * pick between technical adapter types for standard endpoints.
 */
export function detectAdapterFromBaseUrl(rawUrl: string): AiAdapterKind {
  const lower = rawUrl.trim().toLowerCase();
  // Explicit OpenAI-compatible endpoints (e.g. Gemini's `/v1beta/openai` or Groq's `/openai/v1`)
  if (/\/openai(?:\/|$)/i.test(lower)) return 'openai_compat';
  if (lower.includes('anthropic.com')) return 'anthropic';
  if (
    lower.includes('generativelanguage.googleapis.com') ||
    lower.includes('aiplatform.googleapis.com')
  ) {
    return 'gemini';
  }
  return 'openai_compat';
}

/** Derive a clean, human-readable default provider name from a Base URL hostname. */
export function deriveProviderNameFromUrl(rawUrl: string): string {
  const match = /^https?:\/\/([^/:?#]+)/i.exec(rawUrl.trim());
  const host = (match?.[1] ?? rawUrl.trim()).toLowerCase().replace(/^www\./, '');
  if (host === 'api.openai.com') return 'OpenAI';
  if (host === 'openrouter.ai') return 'OpenRouter';
  if (host === 'api.deepseek.com') return 'DeepSeek';
  if (host === 'api.groq.com') return 'Groq';
  if (host === 'api.anthropic.com') return 'Anthropic';
  if (host === 'generativelanguage.googleapis.com') return 'Google Gemini';
  if (host === 'api.together.xyz') return 'Together AI';
  if (host === 'api.mistral.ai') return 'Mistral';
  if (host === 'api.x.ai') return 'xAI';
  if (host === 'api.avalai.ir') return 'AvalAI';
  if (host === 'api.gapgpt.app') return 'GapGPT';
  return host.slice(0, 60) || 'AI Provider';
}

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiCompletionRequest {
  model: string;
  systemPrompt?: string;
  messages: AiChatMessage[];
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
}

export interface AiCompletionResult {
  text: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  finishReason: string | null;
  latencyMs: number;
  /** True when provider rejected response_format/responseMimeType and succeeded after auto-fallback. */
  jsonModeFallback?: boolean;
}

export interface RemoteModelInfo {
  id: string;
  displayName: string;
  ownedBy: string | null;
  contextWindow: number | null;
  maxOutputTokens: number | null;
  /** True for free-tier models such as OpenRouter `:free` variants. */
  isFree: boolean;
}

export type AiErrorCategory =
  | 'auth'
  | 'rate_limit'
  | 'not_found'
  | 'bad_request'
  | 'server'
  | 'timeout'
  | 'network'
  | 'invalid_output';

export class AiProviderError extends Error {
  constructor(
    public readonly category: AiErrorCategory,
    message: string,
    public readonly httpStatus?: number,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = 'AiProviderError';
  }
}

function tryParseJsonRelaxed<T>(candidate: string): { ok: true; value: T } | { ok: false } {
  const s = candidate.replace(/^\uFEFF/, '').trim();
  if (!s) return { ok: false };
  try {
    return { ok: true, value: JSON.parse(s) as T };
  } catch {
    // Repair common minor LLM JSON quirks: trailing commas before } or ]
    const noTrailingCommas = s.replace(/,\s*([}\]])/g, '$1');
    if (noTrailingCommas !== s) {
      try {
        return { ok: true, value: JSON.parse(noTrailingCommas) as T };
      } catch {
        // continue
      }
    }
    return { ok: false };
  }
}

/**
 * Extract and parse a JSON object or array from potentially noisy LLM text output
 * (strips `<think>...</think>` reasoning blocks, markdown fences, trailing commas,
 * and scans for balanced JSON payloads).
 */
export function extractJsonFromAiOutput<T = unknown>(raw: string): T {
  const cleaned = raw
    .replace(/^\uFEFF/, '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
  if (!cleaned) {
    throw new AiProviderError('invalid_output', 'AI returned an empty response.', undefined, true);
  }

  // 1. Direct parse fast-path
  const direct = tryParseJsonRelaxed<T>(cleaned);
  if (direct.ok) return direct.value;

  // 2. Markdown code fences ```json ... ``` (try all fences in case earlier block is non-JSON)
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  for (let m = fenceRe.exec(cleaned); m !== null; m = fenceRe.exec(cleaned)) {
    const parsed = tryParseJsonRelaxed<T>(m[1] ?? '');
    if (parsed.ok) return parsed.value;
  }

  // 3. Scan for balanced {...} or [...] blocks (handles prose containing stray braces before JSON)
  let sawUnclosedBlock = false;
  let searchFrom = 0;
  while (searchFrom < cleaned.length) {
    const startObj = cleaned.indexOf('{', searchFrom);
    const startArr = cleaned.indexOf('[', searchFrom);
    const start =
      startObj >= 0 && startArr >= 0 ? Math.min(startObj, startArr) : Math.max(startObj, startArr);
    if (start < 0) break;

    const openChar = cleaned[start]!;
    const closeChar = openChar === '{' ? '}' : ']';
    let depth = 0;
    let inString = false;
    let escaped = false;
    let closedAt = -1;

    for (let i = start; i < cleaned.length; i++) {
      const ch = cleaned[i]!;
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === openChar) {
        depth++;
      } else if (ch === closeChar) {
        depth--;
        if (depth === 0) {
          closedAt = i;
          break;
        }
      }
    }

    if (closedAt >= 0) {
      const parsed = tryParseJsonRelaxed<T>(cleaned.slice(start, closedAt + 1));
      if (parsed.ok) return parsed.value;
      searchFrom = start + 1;
    } else {
      sawUnclosedBlock = true;
      break;
    }
  }

  if (sawUnclosedBlock) {
    throw new AiProviderError(
      'invalid_output',
      'AI JSON response was truncated before completion (output token limit reached).',
      undefined,
      true,
    );
  }
  throw new AiProviderError('invalid_output', 'AI output was not valid JSON.', undefined, true);
}
