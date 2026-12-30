import type {
  AiAdapterKind,
  AiModelRole,
  AiOperationKind,
  AiProviderScope,
  AiUsageStatus,
} from '../ai/types.js';
import type { Clock, SqlDriver, SqlValue } from '../ports.js';
import { normalizePage, type PageResult } from './repositories.js';

// ---------------------------------------------------------------------------
// AI Providers
// ---------------------------------------------------------------------------

export interface AiProvider {
  id: number;
  scope: AiProviderScope;
  channelId: number | null;
  name: string;
  adapter: AiAdapterKind;
  baseUrl: string;
  hasApiKey: boolean;
  hasExtraHeaders: boolean;
  priority: number;
  isActive: boolean;
  timeoutMs: number;
  maxRetries: number;
  consecutiveFailures: number;
  circuitOpenUntil: number | null;
  lastError: string | null;
  lastLatencyMs: number | null;
  lastSuccessAt: number | null;
  lastFailureAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface AiProviderWithSecrets extends AiProvider {
  apiKeyEnc: string | null;
  extraHeadersEnc: string | null;
}

interface ProviderRow {
  id: number;
  scope: AiProviderScope;
  channel_id: number | null;
  name: string;
  adapter: AiAdapterKind;
  base_url: string;
  api_key_enc: string | null;
  extra_headers_enc: string | null;
  priority: number;
  is_active: number;
  timeout_ms: number;
  max_retries: number;
  consecutive_failures: number;
  circuit_open_until: number | null;
  last_error: string | null;
  last_latency_ms: number | null;
  last_success_at: number | null;
  last_failure_at: number | null;
  created_at: number;
  updated_at: number;
}

function toProviderWithSecrets(r: ProviderRow): AiProviderWithSecrets {
  return {
    id: Number(r.id),
    scope: r.scope,
    channelId: r.channel_id === null ? null : Number(r.channel_id),
    name: r.name,
    adapter: r.adapter,
    baseUrl: r.base_url,
    hasApiKey: Boolean(r.api_key_enc),
    hasExtraHeaders: Boolean(r.extra_headers_enc),
    apiKeyEnc: r.api_key_enc,
    extraHeadersEnc: r.extra_headers_enc,
    priority: Number(r.priority),
    isActive: Number(r.is_active) !== 0,
    timeoutMs: Number(r.timeout_ms),
    maxRetries: Number(r.max_retries),
    consecutiveFailures: Number(r.consecutive_failures),
    circuitOpenUntil: r.circuit_open_until === null ? null : Number(r.circuit_open_until),
    lastError: r.last_error,
    lastLatencyMs: r.last_latency_ms === null ? null : Number(r.last_latency_ms),
    lastSuccessAt: r.last_success_at === null ? null : Number(r.last_success_at),
    lastFailureAt: r.last_failure_at === null ? null : Number(r.last_failure_at),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

export function stripProviderSecrets(p: AiProviderWithSecrets): AiProvider {
  const { apiKeyEnc: _k, extraHeadersEnc: _h, ...pub } = p;
  return pub;
}

export class AiProviderRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async create(input: {
    scope: AiProviderScope;
    channelId: number | null;
    name: string;
    adapter: AiAdapterKind;
    baseUrl: string;
    apiKeyEnc: string | null;
    extraHeadersEnc?: string | null;
    priority?: number;
    timeoutMs?: number;
    maxRetries?: number;
  }): Promise<AiProvider> {
    const now = this.clock.now();
    const res = await this.db.run(
      `INSERT INTO ai_providers (
         scope, channel_id, name, adapter, base_url, api_key_enc, extra_headers_enc,
         priority, is_active, timeout_ms, max_retries, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
       RETURNING *`,
      [
        input.scope,
        input.channelId,
        input.name,
        input.adapter,
        input.baseUrl,
        input.apiKeyEnc,
        input.extraHeadersEnc ?? null,
        input.priority ?? 100,
        input.timeoutMs ?? 30_000,
        input.maxRetries ?? 1,
        now,
        now,
      ],
    );
    return stripProviderSecrets(toProviderWithSecrets(res.rows[0] as unknown as ProviderRow));
  }

  async getById(id: number): Promise<AiProvider | null> {
    const row = await this.db.get<ProviderRow>('SELECT * FROM ai_providers WHERE id = ?', [id]);
    return row ? stripProviderSecrets(toProviderWithSecrets(row)) : null;
  }

  async getByIdWithSecrets(id: number): Promise<AiProviderWithSecrets | null> {
    const row = await this.db.get<ProviderRow>('SELECT * FROM ai_providers WHERE id = ?', [id]);
    return row ? toProviderWithSecrets(row) : null;
  }

  async listPublic(page = 1, pageSize = 6): Promise<PageResult<AiProvider>> {
    const countRow = await this.db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM ai_providers WHERE scope = 'public'",
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<ProviderRow>(
      "SELECT * FROM ai_providers WHERE scope = 'public' ORDER BY priority ASC, id ASC LIMIT ? OFFSET ?",
      [pageSize, norm.offset],
    );
    return {
      items: rows.map((r) => stripProviderSecrets(toProviderWithSecrets(r))),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  async listByChannel(channelId: number, page = 1, pageSize = 6): Promise<PageResult<AiProvider>> {
    const countRow = await this.db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM ai_providers WHERE scope = 'channel' AND channel_id = ?",
      [channelId],
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<ProviderRow>(
      "SELECT * FROM ai_providers WHERE scope = 'channel' AND channel_id = ? ORDER BY priority ASC, id ASC LIMIT ? OFFSET ?",
      [channelId, pageSize, norm.offset],
    );
    return {
      items: rows.map((r) => stripProviderSecrets(toProviderWithSecrets(r))),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  async countByChannel(channelId: number): Promise<number> {
    const row = await this.db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM ai_providers WHERE scope = 'channel' AND channel_id = ?",
      [channelId],
    );
    return Number(row?.n ?? 0);
  }

  async listActiveWithSecrets(
    scope: AiProviderScope,
    channelId: number | null,
  ): Promise<AiProviderWithSecrets[]> {
    const rows =
      scope === 'public'
        ? await this.db.all<ProviderRow>(
            "SELECT * FROM ai_providers WHERE scope = 'public' AND is_active = 1 ORDER BY priority ASC, id ASC",
          )
        : await this.db.all<ProviderRow>(
            "SELECT * FROM ai_providers WHERE scope = 'channel' AND channel_id = ? AND is_active = 1 ORDER BY priority ASC, id ASC",
            [channelId],
          );
    return rows.map(toProviderWithSecrets);
  }

  async listAllPublic(): Promise<AiProvider[]> {
    const rows = await this.db.all<ProviderRow>(
      "SELECT * FROM ai_providers WHERE scope = 'public' ORDER BY priority ASC, id ASC",
    );
    return rows.map((r) => stripProviderSecrets(toProviderWithSecrets(r)));
  }

  async update(
    id: number,
    patch: Partial<{
      name: string;
      adapter: AiAdapterKind;
      baseUrl: string;
      apiKeyEnc: string | null;
      extraHeadersEnc: string | null;
      priority: number;
      isActive: boolean;
      timeoutMs: number;
      maxRetries: number;
    }>,
  ): Promise<AiProvider | null> {
    const sets: string[] = [];
    const params: SqlValue[] = [];
    const add = (col: string, val: SqlValue) => {
      sets.push(`${col} = ?`);
      params.push(val);
    };
    if (patch.name !== undefined) add('name', patch.name);
    if (patch.adapter !== undefined) add('adapter', patch.adapter);
    if (patch.baseUrl !== undefined) add('base_url', patch.baseUrl);
    if (patch.apiKeyEnc !== undefined) add('api_key_enc', patch.apiKeyEnc);
    if (patch.extraHeadersEnc !== undefined) add('extra_headers_enc', patch.extraHeadersEnc);
    if (patch.priority !== undefined) add('priority', patch.priority);
    if (patch.isActive !== undefined) add('is_active', patch.isActive ? 1 : 0);
    if (patch.timeoutMs !== undefined) add('timeout_ms', patch.timeoutMs);
    if (patch.maxRetries !== undefined) add('max_retries', patch.maxRetries);
    if (sets.length === 0) return this.getById(id);

    add('updated_at', this.clock.now());
    params.push(id);
    const res = await this.db.run(
      `UPDATE ai_providers SET ${sets.join(', ')} WHERE id = ? RETURNING *`,
      params,
    );
    return res.rows[0]
      ? stripProviderSecrets(toProviderWithSecrets(res.rows[0] as unknown as ProviderRow))
      : null;
  }

  async recordSuccess(id: number, latencyMs: number): Promise<void> {
    const now = this.clock.now();
    await this.db.run(
      `UPDATE ai_providers
          SET consecutive_failures = 0,
              circuit_open_until = NULL,
              last_error = NULL,
              last_latency_ms = ?,
              last_success_at = ?,
              updated_at = ?
        WHERE id = ?`,
      [Math.max(0, Math.round(latencyMs)), now, now, id],
    );
  }

  async recordFailure(
    id: number,
    errorMessage: string,
    openCircuitThreshold: number,
    cooldownSeconds: number,
  ): Promise<AiProvider | null> {
    const now = this.clock.now();
    const cur = await this.getById(id);
    if (!cur) return null;
    const nextFailures = cur.consecutiveFailures + 1;
    const openUntil =
      nextFailures >= openCircuitThreshold ? now + cooldownSeconds : cur.circuitOpenUntil;
    const res = await this.db.run(
      `UPDATE ai_providers
          SET consecutive_failures = ?,
              circuit_open_until = ?,
              last_error = ?,
              last_failure_at = ?,
              updated_at = ?
        WHERE id = ?
        RETURNING *`,
      [nextFailures, openUntil, errorMessage.slice(0, 400), now, now, id],
    );
    return res.rows[0]
      ? stripProviderSecrets(toProviderWithSecrets(res.rows[0] as unknown as ProviderRow))
      : null;
  }

  async resetCircuit(id: number): Promise<AiProvider | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE ai_providers
          SET consecutive_failures = 0,
              circuit_open_until = NULL,
              last_error = NULL,
              updated_at = ?
        WHERE id = ?
        RETURNING *`,
      [now, id],
    );
    return res.rows[0]
      ? stripProviderSecrets(toProviderWithSecrets(res.rows[0] as unknown as ProviderRow))
      : null;
  }

  async delete(id: number): Promise<boolean> {
    await this.db.run('DELETE FROM ai_models WHERE provider_id = ?', [id]);
    const res = await this.db.run('DELETE FROM ai_providers WHERE id = ?', [id]);
    return res.rowsAffected > 0;
  }
}

// ---------------------------------------------------------------------------
// AI Models (Enabled per Provider)
// ---------------------------------------------------------------------------

export interface AiModel {
  id: number;
  providerId: number;
  modelId: string;
  displayName: string;
  role: AiModelRole;
  priority: number;
  isActive: boolean;
  contextWindow: number | null;
  maxOutputTokens: number;
  inputCentsPer1m: number;
  outputCentsPer1m: number;
  supportsJson: boolean;
  consecutiveFailures: number;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

interface ModelRow {
  id: number;
  provider_id: number;
  model_id: string;
  display_name: string;
  role: AiModelRole;
  priority: number;
  is_active: number;
  context_window: number | null;
  max_output_tokens: number;
  input_cents_per_1m: number;
  output_cents_per_1m: number;
  supports_json: number;
  consecutive_failures: number;
  last_error: string | null;
  created_at: number;
  updated_at: number;
}

function toModel(r: ModelRow): AiModel {
  return {
    id: Number(r.id),
    providerId: Number(r.provider_id),
    modelId: r.model_id,
    displayName: r.display_name,
    role: r.role,
    priority: Number(r.priority),
    isActive: Number(r.is_active) !== 0,
    contextWindow: r.context_window === null ? null : Number(r.context_window),
    maxOutputTokens: Number(r.max_output_tokens),
    inputCentsPer1m: Number(r.input_cents_per_1m),
    outputCentsPer1m: Number(r.output_cents_per_1m),
    supportsJson: Number(r.supports_json) !== 0,
    consecutiveFailures: Number(r.consecutive_failures),
    lastError: r.last_error,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

export class AiModelRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async upsert(input: {
    providerId: number;
    modelId: string;
    displayName?: string;
    role?: AiModelRole;
    priority?: number;
    contextWindow?: number | null;
    maxOutputTokens?: number;
    inputCentsPer1m?: number;
    outputCentsPer1m?: number;
    supportsJson?: boolean;
  }): Promise<AiModel> {
    const now = this.clock.now();
    const displayName = (input.displayName?.trim() || input.modelId).slice(0, 120);
    const res = await this.db.run(
      `INSERT INTO ai_models (
         provider_id, model_id, display_name, role, priority, is_active,
         context_window, max_output_tokens, input_cents_per_1m, output_cents_per_1m,
         supports_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (provider_id, model_id) DO UPDATE SET
         display_name = excluded.display_name,
         is_active = 1,
         context_window = COALESCE(excluded.context_window, ai_models.context_window),
         updated_at = excluded.updated_at
       RETURNING *`,
      [
        input.providerId,
        input.modelId.trim(),
        displayName,
        input.role ?? 'default',
        input.priority ?? 100,
        input.contextWindow ?? null,
        input.maxOutputTokens ?? 2048,
        input.inputCentsPer1m ?? 0,
        input.outputCentsPer1m ?? 0,
        input.supportsJson === false ? 0 : 1,
        now,
        now,
      ],
    );
    return toModel(res.rows[0] as unknown as ModelRow);
  }

  async getById(id: number): Promise<AiModel | null> {
    const row = await this.db.get<ModelRow>('SELECT * FROM ai_models WHERE id = ?', [id]);
    return row ? toModel(row) : null;
  }

  async getByProviderAndModelId(providerId: number, modelId: string): Promise<AiModel | null> {
    const row = await this.db.get<ModelRow>(
      'SELECT * FROM ai_models WHERE provider_id = ? AND model_id = ?',
      [providerId, modelId],
    );
    return row ? toModel(row) : null;
  }

  async listByProvider(providerId: number, page = 1, pageSize = 8): Promise<PageResult<AiModel>> {
    const countRow = await this.db.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM ai_models WHERE provider_id = ?',
      [providerId],
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<ModelRow>(
      'SELECT * FROM ai_models WHERE provider_id = ? ORDER BY priority ASC, id ASC LIMIT ? OFFSET ?',
      [providerId, pageSize, norm.offset],
    );
    return {
      items: rows.map(toModel),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  async listAllActiveByProvider(providerId: number): Promise<AiModel[]> {
    const rows = await this.db.all<ModelRow>(
      'SELECT * FROM ai_models WHERE provider_id = ? AND is_active = 1 ORDER BY priority ASC, id ASC',
      [providerId],
    );
    return rows.map(toModel);
  }

  async listModelIdsByProvider(providerId: number): Promise<string[]> {
    const rows = await this.db.all<{ model_id: string }>(
      'SELECT model_id FROM ai_models WHERE provider_id = ? AND is_active = 1',
      [providerId],
    );
    return rows.map((r) => r.model_id);
  }

  async countByProvider(providerId: number): Promise<number> {
    const row = await this.db.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM ai_models WHERE provider_id = ?',
      [providerId],
    );
    return Number(row?.n ?? 0);
  }

  async update(
    id: number,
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
  ): Promise<AiModel | null> {
    const sets: string[] = [];
    const params: SqlValue[] = [];
    const add = (col: string, val: SqlValue) => {
      sets.push(`${col} = ?`);
      params.push(val);
    };
    if (patch.displayName !== undefined) add('display_name', patch.displayName);
    if (patch.role !== undefined) add('role', patch.role);
    if (patch.priority !== undefined) add('priority', patch.priority);
    if (patch.isActive !== undefined) add('is_active', patch.isActive ? 1 : 0);
    if (patch.maxOutputTokens !== undefined) add('max_output_tokens', patch.maxOutputTokens);
    if (patch.inputCentsPer1m !== undefined) add('input_cents_per_1m', patch.inputCentsPer1m);
    if (patch.outputCentsPer1m !== undefined) add('output_cents_per_1m', patch.outputCentsPer1m);
    if (patch.supportsJson !== undefined) add('supports_json', patch.supportsJson ? 1 : 0);
    if (sets.length === 0) return this.getById(id);

    add('updated_at', this.clock.now());
    params.push(id);
    const res = await this.db.run(
      `UPDATE ai_models SET ${sets.join(', ')} WHERE id = ? RETURNING *`,
      params,
    );
    return res.rows[0] ? toModel(res.rows[0] as unknown as ModelRow) : null;
  }

  async recordOutcome(id: number, errorMessage: string | null): Promise<void> {
    const now = this.clock.now();
    if (errorMessage === null) {
      await this.db.run(
        'UPDATE ai_models SET consecutive_failures = 0, last_error = NULL, updated_at = ? WHERE id = ?',
        [now, id],
      );
    } else {
      await this.db.run(
        'UPDATE ai_models SET consecutive_failures = consecutive_failures + 1, last_error = ?, updated_at = ? WHERE id = ?',
        [errorMessage.slice(0, 300), now, id],
      );
    }
  }

  async delete(id: number): Promise<boolean> {
    const res = await this.db.run('DELETE FROM ai_models WHERE id = ?', [id]);
    return res.rowsAffected > 0;
  }

  async deleteByProviderAndModelId(providerId: number, modelId: string): Promise<boolean> {
    const res = await this.db.run('DELETE FROM ai_models WHERE provider_id = ? AND model_id = ?', [
      providerId,
      modelId,
    ]);
    return res.rowsAffected > 0;
  }
}

// ---------------------------------------------------------------------------
// AI Usage & Cost Telemetry
// ---------------------------------------------------------------------------

export interface AiUsageSummary {
  totalRequests: number;
  okRequests: number;
  errorRequests: number;
  promptTokens: number;
  completionTokens: number;
  estimatedCostMicros: number;
  avgLatencyMs: number;
}

export class AiUsageRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async record(input: {
    providerId: number;
    modelId: string;
    channelId?: number | null;
    userId?: number | null;
    operation: AiOperationKind;
    status: AiUsageStatus;
    promptTokens?: number;
    completionTokens?: number;
    estimatedCostMicros?: number;
    latencyMs?: number;
    errorMessage?: string | null;
  }): Promise<void> {
    await this.db.run(
      `INSERT INTO ai_usage_logs (
         provider_id, model_id, channel_id, user_id, operation, status,
         prompt_tokens, completion_tokens, estimated_cost_micros, latency_ms,
         error_message, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.providerId,
        input.modelId,
        input.channelId ?? null,
        input.userId ?? null,
        input.operation,
        input.status,
        Math.max(0, Math.round(input.promptTokens ?? 0)),
        Math.max(0, Math.round(input.completionTokens ?? 0)),
        Math.max(0, Math.round(input.estimatedCostMicros ?? 0)),
        Math.max(0, Math.round(input.latencyMs ?? 0)),
        input.errorMessage ? input.errorMessage.slice(0, 300) : null,
        this.clock.now(),
      ],
    );
  }

  async summarize(opts?: { sinceSeconds?: number; channelId?: number }): Promise<AiUsageSummary> {
    const clauses: string[] = [];
    const params: SqlValue[] = [];
    if (opts?.sinceSeconds !== undefined) {
      clauses.push('created_at >= ?');
      params.push(this.clock.now() - opts.sinceSeconds);
    }
    if (opts?.channelId !== undefined) {
      clauses.push('channel_id = ?');
      params.push(opts.channelId);
    }
    const where = clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '';
    const row = await this.db.get<{
      total: number;
      ok_n: number;
      err_n: number;
      pt: number;
      ct: number;
      cost: number;
      avg_lat: number;
    }>(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END), 0) AS ok_n,
              COALESCE(SUM(CASE WHEN status <> 'ok' THEN 1 ELSE 0 END), 0) AS err_n,
              COALESCE(SUM(prompt_tokens), 0) AS pt,
              COALESCE(SUM(completion_tokens), 0) AS ct,
              COALESCE(SUM(estimated_cost_micros), 0) AS cost,
              COALESCE(AVG(latency_ms), 0) AS avg_lat
         FROM ai_usage_logs${where}`,
      params,
    );
    return {
      totalRequests: Number(row?.total ?? 0),
      okRequests: Number(row?.ok_n ?? 0),
      errorRequests: Number(row?.err_n ?? 0),
      promptTokens: Number(row?.pt ?? 0),
      completionTokens: Number(row?.ct ?? 0),
      estimatedCostMicros: Number(row?.cost ?? 0),
      avgLatencyMs: Math.round(Number(row?.avg_lat ?? 0)),
    };
  }

  async pruneOlderThan(olderThanSeconds = 60 * 86_400, limit = 1000): Promise<number> {
    const cutoff = this.clock.now() - olderThanSeconds;
    const res = await this.db.run(
      `DELETE FROM ai_usage_logs WHERE id IN (
         SELECT id FROM ai_usage_logs WHERE created_at < ? ORDER BY id LIMIT ?)`,
      [cutoff, limit],
    );
    return res.rowsAffected;
  }
}
