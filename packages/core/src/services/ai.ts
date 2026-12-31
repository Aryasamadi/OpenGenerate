import {
  type AiAdapterCallContext,
  listAdapterModels,
  normalizeAiBaseUrl,
  runAdapterCompletion,
} from '../ai/adapters.js';
import { type CatalogSearchResult, filterAndPaginateCatalog } from '../ai/catalog.js';
import {
  type AiAdapterKind,
  type AiChatMessage,
  type AiCompletionResult,
  type AiErrorCategory,
  type AiModelRole,
  type AiOperationKind,
  AiProviderError,
  type AiProviderScope,
  defaultBaseUrlForAdapter,
  deriveProviderNameFromUrl,
  detectAdapterFromBaseUrl,
  extractJsonFromAiOutput,
  type RemoteModelInfo,
} from '../ai/types.js';
import type { Clock, HttpFetch, KvStore, Logger } from '../ports.js';
import type { SecretBox } from '../security/crypto.js';
import type { Channel, ChannelRepository } from '../storage/phase3-repositories.js';
import type {
  AiModel,
  AiModelRepository,
  AiProvider,
  AiProviderRepository,
  AiProviderWithSecrets,
  AiUsageRepository,
  AiUsageSummary,
} from '../storage/phase5-repositories.js';
import type { AuditRepository, PageResult, UserRepository } from '../storage/repositories.js';
import { DomainError } from './errors.js';
import type { PlanService } from './plans.js';
import type { UserManagementService } from './user-management.js';

const CATALOG_CACHE_TTL_SEC = 600; // 10 minutes
const MAX_CACHED_MODELS = 400; // Keep KV payload well under Telegram Serverless 64 KB cap
const MAX_PRIVATE_PROVIDERS_PER_CHANNEL = 5;
const MAX_PROMPT_CHARS = 60_000;
const VALID_ADAPTERS = new Set<AiAdapterKind>(['openai_compat', 'anthropic', 'gemini']);
const VALID_ROLES = new Set<AiModelRole>(['default', 'fast', 'quality', 'qa']);

// Compact tuple stored in KV to stay well under 64 KB even for 350+ OpenRouter models
type CompactCatalogTuple = [
  string, // id
  string, // displayName
  string | null, // ownedBy
  number | null, // contextWindow
  number | null, // maxOutputTokens
  number, // isFree (0 | 1)
];

export interface CreateAiProviderInput {
  scope: AiProviderScope;
  channelId?: number | null;
  /** Optional: auto-derived cleanly from Base URL hostname when omitted. */
  name?: string | null;
  /** Optional: auto-detected from Base URL (`anthropic`, `gemini`, or default `openai_compat`). */
  adapter?: AiAdapterKind | null;
  baseUrl?: string | null;
  /** Optional for keyless local gateways; encrypted via SecretBox when provided. */
  apiKey?: string | null;
  extraHeaders?: Record<string, string> | null;
  priority?: number;
  timeoutMs?: number;
  maxRetries?: number;
  /** Completely optional: models can be discovered & enabled afterwards via Browse/Search Models. */
  initialModelId?: string | null;
}

export type ProviderConnectionFailureCode =
  | 'connection_failed'
  | 'invalid_api_key'
  | 'invalid_endpoint'
  | 'unsupported_model'
  | 'rate_limited'
  | 'invalid_response'
  | 'no_model_selected'
  | 'request_failed';

export interface AiProviderConnectionTestResult {
  ok: boolean;
  provider: AiProvider;
  modelsDiscovered: number;
  defaultModel: AiModel | null;
  completionTested: boolean;
  latencyMs: number;
  replyPreview?: string;
  failureCode?: ProviderConnectionFailureCode;
  httpStatus?: number | null;
  phase?: 'models' | 'completion';
  error?: string;
}

export interface ChannelAiReadiness {
  ready: boolean;
  reason?: 'no_provider' | 'no_model' | 'circuit_open';
  provider?: AiProvider;
  model?: AiModel;
  lastError?: string | null;
}

export interface AiModelTestResult {
  ok: boolean;
  provider: AiProvider;
  model: AiModel;
  latencyMs: number;
  replyPreview?: string;
  promptTokens?: number;
  completionTokens?: number;
  httpStatus?: number | null;
  error?: string;
}

export interface AiBrowseModelsResult extends CatalogSearchResult {
  provider: AiProvider;
  enabledModelIds: string[];
  fromCache: boolean;
}

export interface AiExecutionOptions {
  channelId?: number;
  userId?: number;
  operation: AiOperationKind;
  role?: AiModelRole;
  preferredModelId?: string | null;
  systemPrompt?: string;
  messages: AiChatMessage[];
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  enforceQuota?: boolean;
  /** Optional cap on retries per provider (e.g. 0 during interactive diagnostics for instant failover). */
  maxProviderRetries?: number;
  /** Optional per-request HTTP timeout cap in milliseconds. */
  timeoutMs?: number;
}

export interface AiExecutionResult extends AiCompletionResult {
  providerId: number;
  providerName: string;
  providerScope: AiProviderScope;
  modelRowId: number;
  estimatedCostMicros: number;
  attemptsUsed: number;
}

export interface AiHealthReport {
  providers: Array<{
    provider: AiProvider;
    activeModels: number;
    circuitState: 'healthy' | 'degraded' | 'circuit_open' | 'paused';
  }>;
  usage24h: AiUsageSummary;
  usage7d: AiUsageSummary;
}

function providerAad(scope: AiProviderScope, channelId: number | null): string {
  return scope === 'public' ? 'ai:public' : `ai:channel:${channelId}`;
}

function catalogCacheKey(providerId: number): string {
  return `ai_cat:${providerId}`;
}

function packCatalog(models: readonly RemoteModelInfo[]): CompactCatalogTuple[] {
  return models
    .slice(0, MAX_CACHED_MODELS)
    .map((m) => [
      m.id,
      m.displayName === m.id ? '' : m.displayName.slice(0, 80),
      m.ownedBy,
      m.contextWindow,
      m.maxOutputTokens,
      m.isFree ? 1 : 0,
    ]);
}

function unpackCatalog(raw: CompactCatalogTuple[]): RemoteModelInfo[] {
  return raw.map((t) => ({
    id: t[0],
    displayName: t[1] || t[0],
    ownedBy: t[2],
    contextWindow: t[3],
    maxOutputTokens: t[4],
    isFree: t[5] === 1,
  }));
}

function computeCostMicros(
  promptTokens: number,
  completionTokens: number,
  inputCentsPer1m: number,
  outputCentsPer1m: number,
): number {
  // 1 cent = 10,000 micro-USD => (tokens / 1,000,000) * cents * 10,000 = tokens * cents / 100
  return Math.round((promptTokens * inputCentsPer1m + completionTokens * outputCentsPer1m) / 100);
}

function circuitPolicyForError(err: AiProviderError): { threshold: number; cooldownSec: number } {
  switch (err.category) {
    case 'auth':
      return { threshold: 2, cooldownSec: 300 }; // 5m exclusion on bad credentials
    case 'rate_limit':
      return { threshold: 2, cooldownSec: 120 }; // 2m exclusion on 429/402
    case 'bad_request':
    case 'not_found':
      return { threshold: 4, cooldownSec: 45 }; // Avoid locking out other healthy models on one bad model
    default:
      return { threshold: 3, cooldownSec: 60 }; // 1m exclusion on 5xx/timeout/network
  }
}

export class AiService {
  constructor(
    private readonly providers: AiProviderRepository,
    private readonly models: AiModelRepository,
    private readonly usage: AiUsageRepository,
    private readonly channels: ChannelRepository,
    private readonly users: UserRepository,
    private readonly audit: AuditRepository,
    private readonly kv: KvStore,
    private readonly httpFetch: HttpFetch,
    private readonly clock: Clock,
    private readonly logger: Logger,
    private readonly plans: PlanService,
    private readonly userMgmt: UserManagementService,
    private readonly secretBox?: SecretBox,
    private readonly allowPrivateUrls = false,
  ) {}

  // ---------------------------------------------------------------------------
  // Provider Management (Public & Private BYOK — Model Optional!)
  // ---------------------------------------------------------------------------

  async createProvider(actorId: number, input: CreateAiProviderInput): Promise<AiProvider> {
    const channelId = input.scope === 'channel' ? (input.channelId ?? null) : null;
    if (input.scope === 'public') {
      await this.userMgmt.assertSuperAdmin(actorId);
    } else {
      if (!channelId) {
        throw new DomainError('VALIDATION', 'channelId is required for channel-scoped providers.');
      }
      await this.assertChannelByokAccess(actorId, channelId);
      const count = await this.providers.countByChannel(channelId);
      if (count >= MAX_PRIVATE_PROVIDERS_PER_CHANNEL) {
        throw new DomainError(
          'LIMIT_EXCEEDED',
          `A channel can have at most ${MAX_PRIVATE_PROVIDERS_PER_CHANNEL} private AI providers.`,
        );
      }
    }

    const rawBaseInput = input.baseUrl?.trim() || '';
    const adapter: AiAdapterKind =
      input.adapter ?? (rawBaseInput ? detectAdapterFromBaseUrl(rawBaseInput) : 'openai_compat');
    if (!VALID_ADAPTERS.has(adapter)) {
      throw new DomainError('VALIDATION', 'Adapter must be openai_compat, anthropic, or gemini.');
    }

    const rawBase = rawBaseInput || defaultBaseUrlForAdapter(adapter);
    const baseUrl = normalizeAiBaseUrl(adapter, rawBase, this.allowPrivateUrls);

    const derivedName = input.name?.trim() || deriveProviderNameFromUrl(baseUrl);
    const name = derivedName.slice(0, 80);
    if (name.length < 2) {
      throw new DomainError('VALIDATION', 'Provider name must be at least 2 characters.');
    }

    const priority = input.priority ?? 100;
    if (!Number.isInteger(priority) || priority < 1 || priority > 9999) {
      throw new DomainError('VALIDATION', 'Priority must be an integer between 1 and 9999.');
    }
    const timeoutMs = input.timeoutMs ?? 30_000;
    if (!Number.isInteger(timeoutMs) || timeoutMs < 3000 || timeoutMs > 120_000) {
      throw new DomainError('VALIDATION', 'Timeout must be between 3000 and 120000 ms.');
    }
    const maxRetries = input.maxRetries ?? 1;
    if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 3) {
      throw new DomainError('VALIDATION', 'maxRetries must be between 0 and 3.');
    }

    const trimmedKey = input.apiKey?.trim() || null;
    const apiKeyEnc = trimmedKey
      ? await this.encryptSecret(input.scope, channelId, trimmedKey)
      : null;

    const extraHeadersEnc =
      input.extraHeaders && Object.keys(input.extraHeaders).length > 0
        ? await this.encryptSecret(input.scope, channelId, JSON.stringify(input.extraHeaders))
        : null;

    const created = await this.providers.create({
      scope: input.scope,
      channelId,
      name,
      adapter,
      baseUrl,
      apiKeyEnc,
      extraHeadersEnc,
      priority,
      timeoutMs,
      maxRetries,
    });

    // Optional initial model ID — users may skip this and pick models via Browse/Search Models!
    const initialModel = input.initialModelId?.trim();
    if (initialModel) {
      await this.models.upsert({
        providerId: created.id,
        modelId: initialModel,
        displayName: initialModel,
      });
    }

    await this.audit.record({
      actorId,
      action: 'ai.provider_created',
      targetType: 'ai_provider',
      targetId: String(created.id),
      details: {
        scope: created.scope,
        channelId: created.channelId,
        adapter: created.adapter,
        baseUrl: created.baseUrl,
        hasApiKey: created.hasApiKey,
      },
    });

    return created;
  }

  async listPublicProviders(
    actorId: number,
    page = 1,
    pageSize = 6,
  ): Promise<PageResult<AiProvider>> {
    await this.userMgmt.assertSuperAdmin(actorId);
    return this.providers.listPublic(page, pageSize);
  }

  /** Helper returning the primary default model ID (if any) for each listed provider. */
  async getDefaultModelsMap(providers: readonly AiProvider[]): Promise<Record<number, string>> {
    const out: Record<number, string> = {};
    await Promise.all(
      providers.map(async (p) => {
        const models = await this.models.listAllActiveByProvider(p.id);
        const primary = pickPrimaryDefaultModel(models);
        if (primary) out[p.id] = primary.modelId;
      }),
    );
    return out;
  }

  async listChannelProviders(
    actorId: number,
    channelId: number,
    page = 1,
    pageSize = 6,
  ): Promise<{ channel: Channel; allowPrivateAi: boolean; page: PageResult<AiProvider> }> {
    const channel = await this.assertChannelReadAccess(actorId, channelId);
    const list = await this.providers.listByChannel(channel.id, page, pageSize);
    return { channel, allowPrivateAi: true, page: list };
  }

  async getProviderForActor(
    actorId: number,
    providerId: number,
  ): Promise<{ provider: AiProvider; modelCount: number; defaultModel: AiModel | null }> {
    const provider = await this.assertProviderAccess(actorId, providerId);
    const activeModels = await this.models.listAllActiveByProvider(provider.id);
    const modelCount = await this.models.countByProvider(provider.id);
    return { provider, modelCount, defaultModel: pickPrimaryDefaultModel(activeModels) };
  }

  async updateProvider(
    actorId: number,
    providerId: number,
    patch: Partial<{
      name: string;
      adapter: AiAdapterKind;
      baseUrl: string;
      apiKey: string | null;
      extraHeaders: Record<string, string> | null;
      priority: number;
      isActive: boolean;
      timeoutMs: number;
      maxRetries: number;
    }>,
  ): Promise<AiProvider> {
    const cur = await this.assertProviderAccess(actorId, providerId);

    const nextAdapter = patch.adapter ?? cur.adapter;
    if (!VALID_ADAPTERS.has(nextAdapter)) {
      throw new DomainError('VALIDATION', 'Adapter must be openai_compat, anthropic, or gemini.');
    }

    let baseUrl: string | undefined;
    if (patch.baseUrl !== undefined) {
      baseUrl = normalizeAiBaseUrl(nextAdapter, patch.baseUrl, this.allowPrivateUrls);
    }

    let apiKeyEnc: string | null | undefined;
    if (patch.apiKey !== undefined) {
      const k = patch.apiKey?.trim() || null;
      apiKeyEnc = k ? await this.encryptSecret(cur.scope, cur.channelId, k) : null;
    }

    let extraHeadersEnc: string | null | undefined;
    if (patch.extraHeaders !== undefined) {
      extraHeadersEnc =
        patch.extraHeaders && Object.keys(patch.extraHeaders).length > 0
          ? await this.encryptSecret(cur.scope, cur.channelId, JSON.stringify(patch.extraHeaders))
          : null;
    }

    if (
      patch.priority !== undefined &&
      (!Number.isInteger(patch.priority) || patch.priority < 1 || patch.priority > 9999)
    ) {
      throw new DomainError('VALIDATION', 'Priority must be between 1 and 9999.');
    }

    let nextName: string | undefined;
    if (patch.name !== undefined) {
      const trimmedName = patch.name.trim().slice(0, 80);
      if (trimmedName.length < 2) {
        throw new DomainError('VALIDATION', 'Provider name must be at least 2 characters.');
      }
      nextName = trimmedName;
    }

    let updated = (await this.providers.update(cur.id, {
      name: nextName,
      adapter: patch.adapter,
      baseUrl,
      apiKeyEnc,
      extraHeadersEnc,
      priority: patch.priority,
      isActive: patch.isActive,
      timeoutMs: patch.timeoutMs,
      maxRetries: patch.maxRetries,
    }))!;

    // Invalidate cached remote model catalog & auto-reset circuit breaker whenever
    // endpoint, adapter, credentials, or active status is updated so fixes take effect immediately!
    const connectionChanged =
      patch.adapter !== undefined ||
      patch.baseUrl !== undefined ||
      patch.apiKey !== undefined ||
      patch.extraHeaders !== undefined;
    if (connectionChanged) {
      await this.kv.delete(catalogCacheKey(cur.id));
    }
    if (connectionChanged || patch.isActive === true) {
      if (
        updated.consecutiveFailures > 0 ||
        updated.circuitOpenUntil !== null ||
        updated.lastError
      ) {
        updated = (await this.providers.resetCircuit(cur.id)) ?? updated;
      }
    }

    await this.audit.record({
      actorId,
      action: 'ai.provider_updated',
      targetType: 'ai_provider',
      targetId: String(cur.id),
      details: {
        name: updated.name,
        adapter: updated.adapter,
        baseUrl: updated.baseUrl,
        priority: updated.priority,
        isActive: updated.isActive,
        keyRotated: patch.apiKey !== undefined,
      },
    });

    return updated;
  }

  async resetProviderCircuit(actorId: number, providerId: number): Promise<AiProvider> {
    await this.assertProviderAccess(actorId, providerId);
    const updated = (await this.providers.resetCircuit(providerId))!;
    await this.audit.record({
      actorId,
      action: 'ai.provider_circuit_reset',
      targetType: 'ai_provider',
      targetId: String(providerId),
    });
    return updated;
  }

  async deleteProvider(actorId: number, providerId: number): Promise<AiProvider> {
    const provider = await this.assertProviderAccess(actorId, providerId);
    await this.providers.delete(provider.id);
    await this.kv.delete(catalogCacheKey(provider.id));
    await this.audit.record({
      actorId,
      action: 'ai.provider_deleted',
      targetType: 'ai_provider',
      targetId: String(provider.id),
      details: { scope: provider.scope, channelId: provider.channelId, name: provider.name },
    });
    return provider;
  }

  // ---------------------------------------------------------------------------
  // Remote Model Discovery, Caching, Search & Pagination + Manual Fallback
  // ---------------------------------------------------------------------------

  async fetchRemoteCatalog(
    actorId: number,
    providerId: number,
    opts?: { refresh?: boolean },
  ): Promise<{ provider: AiProvider; models: RemoteModelInfo[]; fromCache: boolean }> {
    const provider = await this.assertProviderAccess(actorId, providerId);
    const cacheKey = catalogCacheKey(provider.id);

    if (!opts?.refresh) {
      const cached = await this.kv.get<CompactCatalogTuple[]>(cacheKey);
      if (Array.isArray(cached) && cached.length > 0) {
        return { provider, models: unpackCatalog(cached), fromCache: true };
      }
    }

    const withSecrets = (await this.providers.getByIdWithSecrets(provider.id))!;
    const callCtx = await this.buildAdapterContext(withSecrets);

    try {
      const remote = await listAdapterModels(this.httpFetch, callCtx);
      if (remote.length > 0) {
        await this.kv.set(cacheKey, packCatalog(remote), CATALOG_CACHE_TTL_SEC);
      }
      return { provider, models: remote, fromCache: false };
    } catch (err) {
      const aiErr = err instanceof AiProviderError ? err : null;
      const msg = err instanceof Error ? err.message : String(err);
      throw new DomainError(
        'CONFLICT',
        `Could not fetch remote models from ${provider.baseUrl}: ${msg}`,
        {
          aiFailureKind: aiErr ? classifyAiFailureCode(aiErr, 'models') : 'connection_failed',
          aiCategory: aiErr?.category ?? 'network',
          httpStatus: aiErr?.httpStatus ?? null,
          providerName: provider.name,
          rawError: msg,
        },
      );
    }
  }

  /**
   * Paginated, multi-token searchable model browser over any provider's live `/models` endpoint
   * (works with custom Base URLs across OpenAI-compat, Anthropic, and Gemini!).
   */
  async browseProviderModels(
    actorId: number,
    providerId: number,
    opts?: {
      query?: string | null;
      family?: string | null;
      page?: number;
      pageSize?: number;
      refresh?: boolean;
    },
  ): Promise<AiBrowseModelsResult> {
    const [{ provider, models, fromCache }, enabledModelIds] = await Promise.all([
      this.fetchRemoteCatalog(actorId, providerId, { refresh: opts?.refresh }),
      this.models.listModelIdsByProvider(providerId),
    ]);

    const search = filterAndPaginateCatalog(models, {
      query: opts?.query,
      family: opts?.family,
      page: opts?.page ?? 1,
      pageSize: opts?.pageSize ?? 8,
    });

    return {
      ...search,
      provider,
      enabledModelIds,
      fromCache,
    };
  }

  /** One-tap toggle of a model from the provider's remote catalog by its stable catalog index. */
  async toggleCatalogModel(
    actorId: number,
    providerId: number,
    catalogIndex: number,
  ): Promise<{ action: 'added' | 'removed'; modelId: string; model?: AiModel }> {
    const { models } = await this.fetchRemoteCatalog(actorId, providerId, { refresh: false });
    const entry = models[catalogIndex];
    if (!entry) {
      throw new DomainError(
        'NOT_FOUND',
        'Model entry expired from cache. Tap Refresh and try again.',
      );
    }

    const existing = await this.models.getByProviderAndModelId(providerId, entry.id);
    if (existing?.isActive) {
      await this.models.delete(existing.id);
      await this.audit.record({
        actorId,
        action: 'ai.model_removed',
        targetType: 'ai_provider',
        targetId: String(providerId),
        details: { modelId: entry.id },
      });
      return { action: 'removed', modelId: entry.id };
    }

    const saved = await this.models.upsert({
      providerId,
      modelId: entry.id,
      displayName: entry.displayName,
      contextWindow: entry.contextWindow,
      maxOutputTokens: entry.maxOutputTokens ?? 4096,
    });
    await this.providers.resetCircuit(providerId);
    await this.audit.record({
      actorId,
      action: 'ai.model_enabled',
      targetType: 'ai_provider',
      targetId: String(providerId),
      details: { modelId: entry.id },
    });
    return { action: 'added', modelId: entry.id, model: saved };
  }

  async addModel(
    actorId: number,
    providerId: number,
    input: {
      modelId: string;
      displayName?: string;
      role?: AiModelRole;
      priority?: number;
      contextWindow?: number | null;
      maxOutputTokens?: number;
      inputCentsPer1m?: number;
      outputCentsPer1m?: number;
      supportsJson?: boolean;
    },
  ): Promise<AiModel> {
    await this.assertProviderAccess(actorId, providerId);
    const modelId = input.modelId.trim();
    if (!modelId || modelId.length > 140) {
      throw new DomainError('VALIDATION', 'Model ID must be between 1 and 140 characters.');
    }
    if (input.role && !VALID_ROLES.has(input.role)) {
      throw new DomainError('VALIDATION', 'Model role must be default, fast, quality, or qa.');
    }
    const saved = await this.models.upsert({
      providerId,
      modelId,
      displayName: input.displayName,
      role: input.role,
      priority: input.priority,
      contextWindow: input.contextWindow,
      maxOutputTokens: input.maxOutputTokens,
      inputCentsPer1m: input.inputCentsPer1m,
      outputCentsPer1m: input.outputCentsPer1m,
      supportsJson: input.supportsJson,
    });
    await this.providers.resetCircuit(providerId);
    await this.audit.record({
      actorId,
      action: 'ai.model_enabled',
      targetType: 'ai_model',
      targetId: String(saved.id),
      details: { providerId, modelId: saved.modelId, role: saved.role },
    });
    return saved;
  }

  async listProviderModels(
    actorId: number,
    providerId: number,
    page = 1,
    pageSize = 8,
  ): Promise<{ provider: AiProvider; page: PageResult<AiModel> }> {
    const provider = await this.assertProviderAccess(actorId, providerId);
    const list = await this.models.listByProvider(provider.id, page, pageSize);
    return { provider, page: list };
  }

  async getModelForActor(
    actorId: number,
    modelRowId: number,
  ): Promise<{ model: AiModel; provider: AiProvider }> {
    const model = await this.models.getById(modelRowId);
    if (!model) throw new DomainError('NOT_FOUND', `AI model #${modelRowId} not found.`);
    const provider = await this.assertProviderAccess(actorId, model.providerId);
    return { model, provider };
  }

  async updateModel(
    actorId: number,
    modelRowId: number,
    patch: Partial<{
      displayName: string;
      role: AiModelRole;
      priority: number;
      isActive: boolean;
      maxOutputTokens: number;
      inputCentsPer1m: number;
      outputCentsPer1m: number;
      supportsJson: boolean;
    }>,
  ): Promise<AiModel> {
    await this.getModelForActor(actorId, modelRowId);
    if (patch.role && !VALID_ROLES.has(patch.role)) {
      throw new DomainError('VALIDATION', 'Invalid model role.');
    }
    return (await this.models.update(modelRowId, patch))!;
  }

  async setDefaultModel(
    actorId: number,
    modelRowId: number,
  ): Promise<{ model: AiModel; provider: AiProvider }> {
    const { model, provider } = await this.getModelForActor(actorId, modelRowId);
    const siblings = await this.models.listAllActiveByProvider(provider.id);
    for (const s of siblings) {
      if (s.id !== model.id && s.role === 'default' && s.priority <= 10) {
        await this.models.update(s.id, { priority: 100 });
      }
    }
    const updated = (await this.models.update(model.id, {
      role: 'default',
      priority: 10,
      isActive: true,
    }))!;
    const freshProvider = (await this.providers.resetCircuit(provider.id)) ?? provider;
    await this.audit.record({
      actorId,
      action: 'ai.model_set_default',
      targetType: 'ai_provider',
      targetId: String(provider.id),
      details: { modelId: updated.modelId },
    });
    return { model: updated, provider: freshProvider };
  }

  async deleteModel(actorId: number, modelRowId: number): Promise<AiProvider> {
    const { model, provider } = await this.getModelForActor(actorId, modelRowId);
    await this.models.delete(model.id);
    await this.audit.record({
      actorId,
      action: 'ai.model_removed',
      targetType: 'ai_provider',
      targetId: String(provider.id),
      details: { modelId: model.modelId },
    });
    return provider;
  }

  // ---------------------------------------------------------------------------
  // Live Provider Connectivity & Model Testing
  // ---------------------------------------------------------------------------

  /**
   * Independent end-to-end provider connectivity check:
   * 1. Probes remote `/models` endpoint (validating URL, TLS/network, API key, and model discovery).
   * 2. If a default/active model is selected, also executes a tiny completion to verify billing/model support
   *    (even when a proxy restricts/omits `GET /models` with 403/404/405/501!).
   * Returns exact HTTP status & provider error without tripping long circuit lockouts during manual testing.
   */
  async testProviderConnection(
    actorId: number,
    providerId: number,
  ): Promise<AiProviderConnectionTestResult> {
    const provider = await this.assertProviderAccess(actorId, providerId);
    const withSecrets = (await this.providers.getByIdWithSecrets(provider.id))!;
    const callCtx = await this.buildAdapterContext(withSecrets);
    const activeModels = await this.models.listAllActiveByProvider(provider.id);
    const defaultModel = pickPrimaryDefaultModel(activeModels);

    const started = Date.now();
    let modelsDiscovered = 0;
    let modelsProbeError: AiProviderError | null = null;

    try {
      const remote = await listAdapterModels(this.httpFetch, {
        ...callCtx,
        timeoutMs: Math.min(provider.timeoutMs, 15_000),
      });
      modelsDiscovered = remote.length;
      if (remote.length > 0) {
        await this.kv.set(catalogCacheKey(provider.id), packCatalog(remote), CATALOG_CACHE_TTL_SEC);
      }
    } catch (err) {
      modelsProbeError =
        err instanceof AiProviderError
          ? err
          : new AiProviderError('network', err instanceof Error ? err.message : String(err));
    }

    // Some proxies restrict or omit `GET /models` (403/404/405/501) while `POST /chat/completions` works fine.
    // Only bail out immediately on `/models` when there is no model to test OR on hard network/timeout/401/429.
    const canStillTestCompletion =
      defaultModel !== null &&
      modelsProbeError !== null &&
      modelsProbeError.category !== 'network' &&
      modelsProbeError.category !== 'timeout' &&
      modelsProbeError.category !== 'rate_limit' &&
      modelsProbeError.httpStatus !== 401;

    if (modelsProbeError && !canStillTestCompletion) {
      const elapsed = Math.max(1, Date.now() - started);
      // Record lastError for visibility, but use high threshold so manual testing never locks out the user
      const updated =
        (await this.providers.recordFailure(provider.id, modelsProbeError.message, 99, 60)) ??
        provider;
      return {
        ok: false,
        provider: updated,
        modelsDiscovered: 0,
        defaultModel,
        completionTested: false,
        latencyMs: elapsed,
        failureCode: classifyAiFailureCode(modelsProbeError, 'models'),
        httpStatus: modelsProbeError.httpStatus ?? null,
        phase: 'models',
        error: modelsProbeError.message,
      };
    }

    // If connected cleanly to `/models` but no model is selected yet, report connectivity OK + next action!
    if (!defaultModel) {
      const elapsed = Math.max(1, Date.now() - started);
      await this.providers.recordSuccess(provider.id, elapsed);
      const fresh = (await this.providers.getById(provider.id)) ?? provider;
      return {
        ok: true,
        provider: fresh,
        modelsDiscovered,
        defaultModel: null,
        completionTested: false,
        latencyMs: elapsed,
        failureCode: 'no_model_selected',
        phase: 'models',
      };
    }

    // Verify live completion on the provider's default model (256 tokens + no temperature=0 so reasoning & Gemini 2.5 models succeed!)
    const compStarted = Date.now();
    try {
      const res = await runAdapterCompletion(this.httpFetch, callCtx, {
        model: defaultModel.modelId,
        messages: [{ role: 'user', content: 'Reply with OK.' }],
        maxTokens: 256,
        timeoutMs: Math.min(provider.timeoutMs, 25_000),
      });
      const costMicros = computeCostMicros(
        res.promptTokens,
        res.completionTokens,
        defaultModel.inputCentsPer1m,
        defaultModel.outputCentsPer1m,
      );
      await Promise.all([
        this.providers.recordSuccess(provider.id, res.latencyMs),
        this.models.recordOutcome(defaultModel.id, null),
        this.usage.record({
          providerId: provider.id,
          modelId: defaultModel.modelId,
          channelId: provider.channelId,
          userId: actorId,
          operation: 'test',
          status: 'ok',
          promptTokens: res.promptTokens,
          completionTokens: res.completionTokens,
          estimatedCostMicros: costMicros,
          latencyMs: res.latencyMs,
        }),
      ]);
      const fresh = (await this.providers.getById(provider.id)) ?? provider;
      return {
        ok: true,
        provider: fresh,
        modelsDiscovered,
        defaultModel,
        completionTested: true,
        latencyMs: res.latencyMs,
        replyPreview: res.text.slice(0, 120),
        phase: 'completion',
      };
    } catch (err) {
      const aiErr =
        err instanceof AiProviderError
          ? err
          : new AiProviderError('network', err instanceof Error ? err.message : String(err));
      const elapsed = Math.max(1, Date.now() - compStarted);
      await Promise.all([
        this.providers.recordFailure(provider.id, aiErr.message, 99, 60),
        this.models.recordOutcome(defaultModel.id, aiErr.message),
        this.usage.record({
          providerId: provider.id,
          modelId: defaultModel.modelId,
          channelId: provider.channelId,
          userId: actorId,
          operation: 'test',
          status: aiErr.category === 'timeout' ? 'timeout' : 'error',
          latencyMs: elapsed,
          errorMessage: aiErr.message,
        }),
      ]);
      const fresh = (await this.providers.getById(provider.id)) ?? provider;
      return {
        ok: false,
        provider: fresh,
        modelsDiscovered,
        defaultModel,
        completionTested: true,
        latencyMs: elapsed,
        failureCode: classifyAiFailureCode(aiErr, 'completion'),
        httpStatus: aiErr.httpStatus ?? null,
        phase: 'completion',
        error: aiErr.message,
      };
    }
  }

  /** Inspect whether a channel has a reachable provider & enabled model without charging quota. */
  async inspectChannelAiReadiness(channelId: number): Promise<ChannelAiReadiness> {
    const channel = await this.channels.getById(channelId);
    if (!channel) return { ready: false, reason: 'no_provider' };

    const now = this.clock.now();

    // Strict priority order: User's own channel providers (by priority) -> Platform public providers last
    const activeProviders: AiProviderWithSecrets[] = [
      ...(await this.providers.listActiveWithSecrets('channel', channel.id)),
      ...(await this.providers.listActiveWithSecrets('public', null)),
    ];

    if (activeProviders.length === 0) {
      return { ready: false, reason: 'no_provider' };
    }

    const healthyProviders = activeProviders.filter(
      (p) => p.circuitOpenUntil === null || p.circuitOpenUntil <= now,
    );
    if (healthyProviders.length === 0) {
      const first = activeProviders[0]!;
      return {
        ready: false,
        reason: 'circuit_open',
        provider: first,
        lastError: first.lastError,
      };
    }

    const candidates = await this.resolveCandidates({
      channel,
      allowPrivate: true,
      role: 'default',
      preferredModelId: channel.contentConfig.preferredModelId,
    });
    if (candidates.length === 0) {
      return {
        ready: false,
        reason: 'no_model',
        provider: healthyProviders[0],
      };
    }

    return {
      ready: true,
      provider: candidates[0]!.provider,
      model: candidates[0]!.model,
    };
  }

  async testModel(actorId: number, modelRowId: number): Promise<AiModelTestResult> {
    const { model, provider } = await this.getModelForActor(actorId, modelRowId);
    const withSecrets = (await this.providers.getByIdWithSecrets(provider.id))!;
    const callCtx = await this.buildAdapterContext(withSecrets);

    const started = Date.now();
    try {
      const res = await runAdapterCompletion(this.httpFetch, callCtx, {
        model: model.modelId,
        messages: [{ role: 'user', content: 'Reply with OK.' }],
        maxTokens: 256,
        timeoutMs: Math.min(provider.timeoutMs, 25_000),
      });
      const costMicros = computeCostMicros(
        res.promptTokens,
        res.completionTokens,
        model.inputCentsPer1m,
        model.outputCentsPer1m,
      );
      await Promise.all([
        this.providers.recordSuccess(provider.id, res.latencyMs),
        this.models.recordOutcome(model.id, null),
        this.usage.record({
          providerId: provider.id,
          modelId: model.modelId,
          channelId: provider.channelId,
          userId: actorId,
          operation: 'test',
          status: 'ok',
          promptTokens: res.promptTokens,
          completionTokens: res.completionTokens,
          estimatedCostMicros: costMicros,
          latencyMs: res.latencyMs,
        }),
      ]);
      const freshProvider = (await this.providers.getById(provider.id))!;
      return {
        ok: true,
        provider: freshProvider,
        model,
        latencyMs: res.latencyMs,
        replyPreview: res.text.slice(0, 120),
        promptTokens: res.promptTokens,
        completionTokens: res.completionTokens,
      };
    } catch (err) {
      const aiErr =
        err instanceof AiProviderError
          ? err
          : new AiProviderError('network', err instanceof Error ? err.message : String(err));
      const elapsed = Math.max(1, Date.now() - started);
      await Promise.all([
        this.providers.recordFailure(provider.id, aiErr.message, 99, 60),
        this.models.recordOutcome(model.id, aiErr.message),
        this.usage.record({
          providerId: provider.id,
          modelId: model.modelId,
          channelId: provider.channelId,
          userId: actorId,
          operation: 'test',
          status: aiErr.category === 'timeout' ? 'timeout' : 'error',
          latencyMs: elapsed,
          errorMessage: aiErr.message,
        }),
      ]);
      const freshProvider = (await this.providers.getById(provider.id))!;
      return {
        ok: false,
        provider: freshProvider,
        model,
        latencyMs: elapsed,
        httpStatus: aiErr.httpStatus ?? null,
        error: aiErr.message,
      };
    }
  }

  // ---------------------------------------------------------------------------
  // Production Resilient Completion Router (Priority, Circuit Breaker, Fallback & Quota)
  // ---------------------------------------------------------------------------

  async complete(opts: AiExecutionOptions): Promise<AiExecutionResult> {
    const totalChars =
      (opts.systemPrompt?.length ?? 0) +
      opts.messages.reduce((sum, m) => sum + m.content.length, 0);
    if (totalChars > MAX_PROMPT_CHARS) {
      throw new DomainError(
        'VALIDATION',
        `AI prompt exceeds maximum length of ${MAX_PROMPT_CHARS} characters.`,
      );
    }

    let channel: Channel | null = null;
    if (opts.channelId !== undefined) {
      channel = await this.channels.getById(opts.channelId);
      if (channel && opts.enforceQuota) {
        const q = await this.plans.consumeDailyQuota(channel.ownerUserId, 'ai_requests', 1);
        if (!q.allowed) {
          throw new DomainError(
            'LIMIT_EXCEEDED',
            `Daily AI request quota reached (${q.used}/${q.limit}). Upgrade your plan or wait until tomorrow UTC.`,
            { limitKind: 'ai_requests', used: q.used, limit: q.limit },
          );
        }
      }
    }

    const candidates = await this.resolveCandidates({
      channel,
      allowPrivate: channel !== null,
      role: opts.role ?? 'default',
      preferredModelId: opts.preferredModelId ?? channel?.contentConfig.preferredModelId ?? null,
    });

    if (candidates.length === 0) {
      let readiness = channel ? await this.inspectChannelAiReadiness(channel.id) : null;
      if (!readiness) {
        const now = this.clock.now();
        const pubActive = await this.providers.listActiveWithSecrets('public', null);
        if (pubActive.length > 0) {
          const healthyPub = pubActive.filter(
            (p) => p.circuitOpenUntil === null || p.circuitOpenUntil <= now,
          );
          readiness =
            healthyPub.length === 0
              ? {
                  ready: false,
                  reason: 'circuit_open',
                  provider: pubActive[0]!,
                  lastError: pubActive[0]!.lastError,
                }
              : { ready: false, reason: 'no_model', provider: healthyPub[0]! };
        }
      }
      if (readiness?.reason === 'circuit_open' && readiness.provider) {
        const statusMatch = /\bHTTP\s*(\d{3})\b/i.exec(readiness.lastError ?? '');
        throw new DomainError(
          'CONFLICT',
          `AI provider "${readiness.provider.name}" is temporarily paused after errors: ${readiness.lastError ?? 'repeated failures'}`,
          {
            aiFailureKind: 'connection_failed',
            httpStatus: statusMatch ? Number(statusMatch[1]) : null,
            providerName: readiness.provider.name,
            rawError: readiness.lastError ?? 'circuit_open',
          },
        );
      }
      if (readiness?.reason === 'no_model' && readiness.provider) {
        throw new DomainError(
          'CONFLICT',
          `AI provider "${readiness.provider.name}" has no enabled models. Select a default model first.`,
          {
            aiFailureKind: 'no_model_selected',
            providerName: readiness.provider.name,
          },
        );
      }
      throw new DomainError(
        'CONFLICT',
        'No healthy AI providers/models are currently available. Configure a provider and enable at least one model.',
        { aiFailureKind: 'no_candidates' },
      );
    }

    let attemptsUsed = 0;
    let lastError: AiProviderError | null = null;
    let lastProviderName: string | null = null;
    let lastModelId: string | null = null;
    const failureSummaries: string[] = [];

    for (const cand of candidates) {
      const callCtx = await this.buildAdapterContext(cand.provider);
      const effectiveRetries =
        opts.maxProviderRetries !== undefined
          ? Math.max(0, Math.min(3, opts.maxProviderRetries))
          : Math.max(0, Math.min(3, cand.provider.maxRetries));
      const maxTries = 1 + effectiveRetries;

      for (let attempt = 1; attempt <= maxTries; attempt++) {
        attemptsUsed++;
        lastProviderName = cand.provider.name;
        lastModelId = cand.model.modelId;
        const started = Date.now();
        try {
          // Do not artificially choke legacy 2048-default models below 4096 when caller needs long Persian JSON
          const effectiveMaxOut =
            cand.model.maxOutputTokens <= 2048
              ? Math.max(cand.model.maxOutputTokens, 4096)
              : cand.model.maxOutputTokens;
          const effectiveTimeout =
            opts.timeoutMs !== undefined
              ? Math.min(cand.provider.timeoutMs, opts.timeoutMs)
              : cand.provider.timeoutMs;
          const res = await runAdapterCompletion(this.httpFetch, callCtx, {
            model: cand.model.modelId,
            systemPrompt: opts.systemPrompt,
            messages: opts.messages,
            temperature: opts.temperature,
            maxTokens: Math.min(opts.maxTokens ?? effectiveMaxOut, effectiveMaxOut),
            jsonMode: opts.jsonMode && cand.model.supportsJson,
            timeoutMs: effectiveTimeout,
          });

          const costMicros = computeCostMicros(
            res.promptTokens,
            res.completionTokens,
            cand.model.inputCentsPer1m,
            cand.model.outputCentsPer1m,
          );

          const postTasks: Promise<unknown>[] = [
            this.providers.recordSuccess(cand.provider.id, res.latencyMs),
            this.models.recordOutcome(cand.model.id, null),
            this.usage.record({
              providerId: cand.provider.id,
              modelId: cand.model.modelId,
              channelId: opts.channelId ?? null,
              userId: opts.userId ?? channel?.ownerUserId ?? null,
              operation: opts.operation,
              status: 'ok',
              promptTokens: res.promptTokens,
              completionTokens: res.completionTokens,
              estimatedCostMicros: costMicros,
              latencyMs: res.latencyMs,
            }),
          ];
          // Remember automatically if this model rejected response_format so future calls skip the wasted 400 retry
          if (res.jsonModeFallback && cand.model.supportsJson) {
            postTasks.push(this.models.update(cand.model.id, { supportsJson: false }));
          }
          await Promise.all(postTasks);

          return {
            ...res,
            providerId: cand.provider.id,
            providerName: cand.provider.name,
            providerScope: cand.provider.scope,
            modelRowId: cand.model.id,
            estimatedCostMicros: costMicros,
            attemptsUsed,
          };
        } catch (err) {
          const aiErr =
            err instanceof AiProviderError
              ? err
              : new AiProviderError(
                  'network',
                  err instanceof Error ? err.message : String(err),
                  undefined,
                  true,
                );
          lastError = aiErr;
          const elapsed = Math.max(1, Date.now() - started);
          const policy = circuitPolicyForError(aiErr);

          await Promise.all([
            this.providers.recordFailure(
              cand.provider.id,
              aiErr.message,
              policy.threshold,
              policy.cooldownSec,
            ),
            this.models.recordOutcome(cand.model.id, aiErr.message),
            this.usage.record({
              providerId: cand.provider.id,
              modelId: cand.model.modelId,
              channelId: opts.channelId ?? null,
              userId: opts.userId ?? channel?.ownerUserId ?? null,
              operation: opts.operation,
              status: aiErr.category === 'timeout' ? 'timeout' : 'error',
              latencyMs: elapsed,
              errorMessage: aiErr.message,
            }),
          ]);

          const tag = `${cand.provider.name}/${cand.model.modelId}: ${aiErr.message}`;
          if (!failureSummaries.includes(tag) && failureSummaries.length < 4) {
            failureSummaries.push(tag);
          }

          this.logger.warn('ai.completion.failed', {
            providerId: cand.provider.id,
            modelId: cand.model.modelId,
            category: aiErr.category,
            httpStatus: aiErr.httpStatus ?? null,
            attempt,
            maxTries,
            error: aiErr.message,
          });

          // Only retry the same provider when the error is transient; otherwise immediately fall back
          if (
            !aiErr.retryable ||
            aiErr.category === 'auth' ||
            aiErr.category === 'not_found' ||
            aiErr.category === 'bad_request'
          ) {
            break;
          }
        }
      }
    }

    const detailMsg =
      failureSummaries.length > 0
        ? failureSummaries.join(' | ')
        : (lastError?.message ?? 'unknown error');
    throw new DomainError(
      'CONFLICT',
      `All AI providers failed (${attemptsUsed} attempt(s)): ${detailMsg}`,
      {
        aiFailureKind: lastError
          ? classifyAiFailureCode(lastError, 'completion')
          : 'request_failed',
        aiCategory: lastError?.category ?? 'network',
        httpStatus: lastError?.httpStatus ?? null,
        providerName: lastProviderName,
        modelId: lastModelId,
        rawError: lastError?.message ?? 'unknown error',
        attemptsSummary: detailMsg,
      },
    );
  }

  /**
   * Execute a structured JSON completion with automatic malformed-output detection & 1-shot repair retry.
   */
  async completeJson<T>(
    opts: AiExecutionOptions,
    validate?: (data: unknown) => T,
  ): Promise<{ data: T; execution: AiExecutionResult }> {
    const first = await this.complete({ ...opts, jsonMode: true });
    try {
      const parsed = extractJsonFromAiOutput<unknown>(first.text);
      const validated = validate ? validate(parsed) : (parsed as T);
      return { data: validated, execution: first };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.usage.record({
        providerId: first.providerId,
        modelId: first.model,
        channelId: opts.channelId ?? null,
        userId: opts.userId ?? null,
        operation: opts.operation,
        status: 'invalid_output',
        latencyMs: first.latencyMs,
        errorMessage: msg,
      });

      const wasTruncated =
        first.finishReason === 'length' ||
        first.finishReason === 'MAX_TOKENS' ||
        /truncated/i.test(msg);
      const repairInstruction = wasTruncated
        ? `Your previous JSON response was cut off before finishing (${msg}). Return a MORE CONCISE, complete, strictly valid JSON object (keep deep_article under 1600 chars) with NO markdown fences or extra text.`
        : `Your previous response was invalid (${msg}). Return ONLY a strictly valid JSON object with no markdown fences, thinking tags, or extra text.`;

      // Automatic repair retry (without charging daily quota twice!)
      const repaired = await this.complete({
        ...opts,
        enforceQuota: false,
        jsonMode: true,
        messages: [
          ...opts.messages,
          { role: 'assistant', content: first.text.slice(0, 1500) },
          { role: 'user', content: repairInstruction },
        ],
      });
      try {
        const parsed2 = extractJsonFromAiOutput<unknown>(repaired.text);
        const validated2 = validate ? validate(parsed2) : (parsed2 as T);
        return { data: validated2, execution: repaired };
      } catch (err2) {
        const msg2 = err2 instanceof Error ? err2.message : String(err2);
        throw new DomainError(
          'CONFLICT',
          `AI (${repaired.providerName}/${repaired.model}) returned an invalid structured response: ${msg2}`,
          {
            aiFailureKind: 'invalid_response',
            aiCategory: 'invalid_output' as AiErrorCategory,
            providerName: repaired.providerName,
            modelId: repaired.model,
            rawError: `${repaired.providerName}/${repaired.model}: ${msg2}`,
          },
        );
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Health & Usage Reporting + Maintenance
  // ---------------------------------------------------------------------------

  async getHealthReport(actorId: number): Promise<AiHealthReport> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const now = this.clock.now();
    const [allPub, usage24h, usage7d] = await Promise.all([
      this.providers.listAllPublic(),
      this.usage.summarize({ sinceSeconds: 86_400 }),
      this.usage.summarize({ sinceSeconds: 7 * 86_400 }),
    ]);

    const rows = await Promise.all(
      allPub.map(async (provider) => {
        const activeModels = (await this.models.listAllActiveByProvider(provider.id)).length;
        const circuitState: 'healthy' | 'degraded' | 'circuit_open' | 'paused' = !provider.isActive
          ? 'paused'
          : provider.circuitOpenUntil !== null && provider.circuitOpenUntil > now
            ? 'circuit_open'
            : provider.consecutiveFailures > 0
              ? 'degraded'
              : 'healthy';
        return { provider, activeModels, circuitState };
      }),
    );

    return { providers: rows, usage24h, usage7d };
  }

  async getChannelUsage(actorId: number, channelId: number): Promise<AiUsageSummary> {
    await this.assertChannelReadAccess(actorId, channelId);
    return this.usage.summarize({ sinceSeconds: 7 * 86_400, channelId });
  }

  async pruneOldUsageLogs(): Promise<number> {
    return this.usage.pruneOlderThan();
  }

  // ---------------------------------------------------------------------------
  // Internal Candidate Resolution, Auth & Secret Helpers
  // ---------------------------------------------------------------------------

  private async resolveCandidates(opts: {
    channel: Channel | null;
    allowPrivate: boolean;
    role: AiModelRole;
    preferredModelId: string | null;
  }): Promise<Array<{ provider: AiProviderWithSecrets; model: AiModel }>> {
    const now = this.clock.now();
    const providerList: AiProviderWithSecrets[] = [];

    // Strict priority: User's primary provider -> User's fallback providers -> Platform public providers LAST!
    if (opts.channel !== null && opts.allowPrivate) {
      providerList.push(
        ...(await this.providers.listActiveWithSecrets('channel', opts.channel.id)),
      );
    }
    providerList.push(...(await this.providers.listActiveWithSecrets('public', null)));

    // Exclude providers whose circuit breaker is currently open
    const healthyProviders = providerList.filter(
      (p) => p.circuitOpenUntil === null || p.circuitOpenUntil <= now,
    );

    const out: Array<{ provider: AiProviderWithSecrets; model: AiModel }> = [];
    for (const provider of healthyProviders) {
      const models = await this.models.listAllActiveByProvider(provider.id);
      if (models.length === 0) continue;

      const sorted = [...models].sort((a, b) => {
        const aPref = opts.preferredModelId && a.modelId === opts.preferredModelId ? 0 : 1;
        const bPref = opts.preferredModelId && b.modelId === opts.preferredModelId ? 0 : 1;
        if (aPref !== bPref) return aPref - bPref;

        const aRole = a.role === opts.role ? 0 : a.role === 'default' ? 1 : 2;
        const bRole = b.role === opts.role ? 0 : b.role === 'default' ? 1 : 2;
        if (aRole !== bRole) return aRole - bRole;

        return a.priority - b.priority || a.id - b.id;
      });

      for (const m of sorted) {
        out.push({ provider, model: m });
      }
    }

    // If a specific preferred model exists, promote it WITHIN its scope only (never let public jump ahead of channel!)
    if (opts.preferredModelId) {
      out.sort((a, b) => {
        const aScope = a.provider.scope === 'channel' ? 0 : 1;
        const bScope = b.provider.scope === 'channel' ? 0 : 1;
        if (aScope !== bScope) return aScope - bScope;
        const aMatch = a.model.modelId === opts.preferredModelId ? 0 : 1;
        const bMatch = b.model.modelId === opts.preferredModelId ? 0 : 1;
        return aMatch - bMatch;
      });
    }

    return out;
  }

  private async buildAdapterContext(p: AiProviderWithSecrets): Promise<AiAdapterCallContext> {
    const apiKey = p.apiKeyEnc ? await this.decryptSecret(p.scope, p.channelId, p.apiKeyEnc) : null;
    let extraHeaders: Record<string, string> | undefined;
    if (p.extraHeadersEnc) {
      const raw = await this.decryptSecret(p.scope, p.channelId, p.extraHeadersEnc);
      extraHeaders = JSON.parse(raw) as Record<string, string>;
    }
    return {
      adapter: p.adapter,
      baseUrl: p.baseUrl,
      apiKey,
      extraHeaders,
      timeoutMs: p.timeoutMs,
      allowPrivateUrls: this.allowPrivateUrls,
    };
  }

  private async assertProviderAccess(actorId: number, providerId: number): Promise<AiProvider> {
    const provider = await this.providers.getById(providerId);
    if (!provider) throw new DomainError('NOT_FOUND', `AI provider #${providerId} not found.`);
    if (provider.scope === 'public') {
      await this.userMgmt.assertSuperAdmin(actorId);
      return provider;
    }
    if (provider.channelId === null) {
      throw new DomainError('CONFLICT', 'Corrupted channel provider record.');
    }
    await this.assertChannelReadAccess(actorId, provider.channelId);
    return provider;
  }

  private async assertChannelReadAccess(actorId: number, channelId: number): Promise<Channel> {
    const actor = await this.users.getById(actorId);
    if (!actor || actor.isBanned) {
      throw new DomainError('FORBIDDEN', 'Account is not authorized.');
    }
    const channel = await this.channels.getById(channelId);
    if (!channel) throw new DomainError('NOT_FOUND', `Channel #${channelId} not found.`);
    if (channel.ownerUserId !== actorId && actor.role !== 'super_admin') {
      throw new DomainError('FORBIDDEN', 'You do not have permission to manage this channel.');
    }
    return channel;
  }

  private async assertChannelByokAccess(actorId: number, channelId: number): Promise<Channel> {
    // Private AI providers (BYOK) are free and unlocked for all channel owners!
    return this.assertChannelReadAccess(actorId, channelId);
  }

  private async encryptSecret(
    scope: AiProviderScope,
    channelId: number | null,
    plaintext: string,
  ): Promise<string> {
    if (!this.secretBox) {
      throw new DomainError(
        'CONFLICT',
        'ENCRYPTION_KEY is not configured on this instance. Set ENCRYPTION_KEY before storing AI API keys.',
        { errorKey: 'encryption_key_missing' },
      );
    }
    try {
      return await this.secretBox.encrypt(plaintext, providerAad(scope, channelId));
    } catch {
      throw new DomainError('CONFLICT', 'Failed to encrypt AI API key.', {
        errorKey: 'encryption_encrypt_failed',
      });
    }
  }

  private async decryptSecret(
    scope: AiProviderScope,
    channelId: number | null,
    envelope: string,
  ): Promise<string> {
    if (!this.secretBox) {
      throw new DomainError(
        'CONFLICT',
        'Cannot decrypt AI API key: ENCRYPTION_KEY is not configured.',
        { errorKey: 'encryption_key_missing' },
      );
    }
    try {
      return await this.secretBox.decrypt(envelope, providerAad(scope, channelId));
    } catch {
      throw new DomainError(
        'CONFLICT',
        'Cannot decrypt AI API key: ENCRYPTION_KEY mismatch or corrupted data.',
        { errorKey: 'encryption_decrypt_failed' },
      );
    }
  }
}

export function pickPrimaryDefaultModel(models: readonly AiModel[]): AiModel | null {
  if (models.length === 0) return null;
  const sorted = [...models].sort((a, b) => {
    const aDef = a.role === 'default' ? 0 : 1;
    const bDef = b.role === 'default' ? 0 : 1;
    if (aDef !== bDef) return aDef - bDef;
    return a.priority - b.priority || a.id - b.id;
  });
  return sorted[0] ?? null;
}

export function classifyAiFailureCode(
  err: AiProviderError,
  phase: 'models' | 'completion',
): ProviderConnectionFailureCode {
  switch (err.category) {
    case 'auth':
      return 'invalid_api_key';
    case 'rate_limit':
      return 'rate_limited';
    case 'timeout':
    case 'network':
      return 'connection_failed';
    case 'invalid_output':
      return 'invalid_response';
    case 'not_found':
      return phase === 'completion' ? 'unsupported_model' : 'invalid_endpoint';
    case 'bad_request': {
      const lower = err.message.toLowerCase();
      if (lower.includes('model') || lower.includes('not found') || lower.includes('unsupported')) {
        return 'unsupported_model';
      }
      return 'request_failed';
    }
    default:
      return 'request_failed';
  }
}
