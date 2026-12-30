import type { Clock, SqlDriver, SqlValue } from '../ports.js';
import { normalizePage, type PageResult } from './repositories.js';

function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  if (code === '23505' || code === 'SQLITE_CONSTRAINT_UNIQUE' || code === 'SQLITE_CONSTRAINT') {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /unique constraint|duplicate key/i.test(msg);
}

// ---------------------------------------------------------------------------
// Wallet Ledger (Single-Statement Atomic Append-Only)
// ---------------------------------------------------------------------------

export type WalletEntryKind =
  'topup' | 'purchase' | 'refund' | 'referral_reward' | 'admin_adjust' | 'receipt_credit';

export interface WalletEntry {
  id: number;
  userId: number;
  seq: number;
  delta: number;
  balanceAfter: number;
  kind: WalletEntryKind;
  refType: string | null;
  refId: string | null;
  note: string | null;
  idempotencyKey: string;
  createdAt: number;
}

interface WalletRow {
  id: number;
  user_id: number;
  seq: number;
  delta: number;
  balance_after: number;
  kind: WalletEntryKind;
  ref_type: string | null;
  ref_id: string | null;
  note: string | null;
  idempotency_key: string;
  created_at: number;
}

function toWalletEntry(r: WalletRow): WalletEntry {
  return {
    id: Number(r.id),
    userId: Number(r.user_id),
    seq: Number(r.seq),
    delta: Number(r.delta),
    balanceAfter: Number(r.balance_after),
    kind: r.kind,
    refType: r.ref_type,
    refId: r.ref_id,
    note: r.note,
    idempotencyKey: r.idempotency_key,
    createdAt: Number(r.created_at),
  };
}

export interface AppendWalletInput {
  userId: number;
  delta: number;
  kind: WalletEntryKind;
  idempotencyKey: string;
  refType?: string | null;
  refId?: string | null;
  note?: string | null;
}

export type AppendWalletResult =
  | { ok: true; entry: WalletEntry; duplicate: boolean }
  | { ok: false; reason: 'insufficient_balance' };

export class WalletLedgerRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async getBalance(userId: number): Promise<number> {
    const row = await this.db.get<{ balance_after: number }>(
      'SELECT balance_after FROM wallet_ledger WHERE user_id = ? ORDER BY seq DESC LIMIT 1',
      [userId],
    );
    return Number(row?.balance_after ?? 0);
  }

  async getByIdempotencyKey(key: string): Promise<WalletEntry | null> {
    const row = await this.db.get<WalletRow>(
      'SELECT * FROM wallet_ledger WHERE idempotency_key = ?',
      [key],
    );
    return row ? toWalletEntry(row) : null;
  }

  /**
   * Append a signed integer delta to a user's wallet atomically in ONE SQL statement.
   *
   * Guarantees across SQLite, PostgreSQL, and Telegram Serverless (without multi-statement transactions):
   *  - Idempotency via UNIQUE(idempotency_key)
   *  - Strict serialization per wallet via UNIQUE(user_id, seq) with automatic retry on concurrent seq clash
   *  - Non-negative balance invariant via HAVING (... + delta >= 0)
   */
  async append(input: AppendWalletInput): Promise<AppendWalletResult> {
    if (!Number.isSafeInteger(input.delta) || input.delta === 0) {
      throw new Error('Wallet delta must be a non-zero safe integer');
    }

    const existing = await this.getByIdempotencyKey(input.idempotencyKey);
    if (existing) return { ok: true, entry: existing, duplicate: true };

    const now = this.clock.now();
    const maxRetries = 12;

    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        const res = await this.db.run(
          `INSERT INTO wallet_ledger (
             user_id, seq, delta, balance_after, kind, ref_type, ref_id, note, idempotency_key, created_at
           )
           SELECT
             ?,
             COALESCE(MAX(seq), 0) + 1,
             ?,
             COALESCE((SELECT balance_after FROM wallet_ledger WHERE user_id = ? ORDER BY seq DESC LIMIT 1), 0) + ?,
             ?, ?, ?, ?, ?, ?
           FROM wallet_ledger
           WHERE user_id = ?
           HAVING COALESCE((SELECT balance_after FROM wallet_ledger WHERE user_id = ? ORDER BY seq DESC LIMIT 1), 0) + ? >= 0
           RETURNING *`,
          [
            input.userId,
            input.delta,
            input.userId,
            input.delta,
            input.kind,
            input.refType ?? null,
            input.refId ?? null,
            input.note ?? null,
            input.idempotencyKey,
            now,
            input.userId,
            input.userId,
            input.delta,
          ],
        );

        if (res.rows.length === 0) {
          // Double-check idempotency in case a concurrent duplicate succeeded just before us.
          const dup = await this.getByIdempotencyKey(input.idempotencyKey);
          if (dup) return { ok: true, entry: dup, duplicate: true };
          return { ok: false, reason: 'insufficient_balance' };
        }

        return {
          ok: true,
          entry: toWalletEntry(res.rows[0] as unknown as WalletRow),
          duplicate: false,
        };
      } catch (err) {
        if (!isUniqueConstraintError(err)) throw err;
        // Distinguish idempotent retry from concurrent (user_id, seq) collision.
        const dup = await this.getByIdempotencyKey(input.idempotencyKey);
        if (dup) return { ok: true, entry: dup, duplicate: true };
        // Concurrent seq collision: loop and recompute against the latest seq + balance.
      }
    }

    throw new Error(`Wallet contention retry budget exhausted for user ${input.userId}`);
  }

  async listByUser(userId: number, page = 1, pageSize = 8): Promise<PageResult<WalletEntry>> {
    const countRow = await this.db.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM wallet_ledger WHERE user_id = ?',
      [userId],
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<WalletRow>(
      'SELECT * FROM wallet_ledger WHERE user_id = ? ORDER BY seq DESC LIMIT ? OFFSET ?',
      [userId, pageSize, norm.offset],
    );
    return {
      items: rows.map(toWalletEntry),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }
}

// ---------------------------------------------------------------------------
// Plans
// ---------------------------------------------------------------------------

export interface Plan {
  id: number;
  slug: string;
  nameEn: string;
  nameFa: string;
  descriptionEn: string;
  descriptionFa: string;
  priceStars: number;
  durationDays: number;
  maxChannels: number;
  maxSourcesPerChannel: number;
  dailyAiRequests: number;
  dailyPosts: number;
  allowPrivateAi: boolean;
  allowDiscussionQa: boolean;
  sortOrder: number;
  isActive: boolean;
  isDefault: boolean;
  createdAt: number;
  updatedAt: number;
}

interface PlanRow {
  id: number;
  slug: string;
  name_en: string;
  name_fa: string;
  description_en: string;
  description_fa: string;
  price_stars: number;
  duration_days: number;
  max_channels: number;
  max_sources_per_channel: number;
  daily_ai_requests: number;
  daily_posts: number;
  allow_private_ai: number;
  allow_discussion_qa: number;
  sort_order: number;
  is_active: number;
  is_default: number;
  created_at: number;
  updated_at: number;
}

function toPlan(r: PlanRow): Plan {
  return {
    id: Number(r.id),
    slug: r.slug,
    nameEn: r.name_en,
    nameFa: r.name_fa,
    descriptionEn: r.description_en,
    descriptionFa: r.description_fa,
    priceStars: Number(r.price_stars),
    durationDays: Number(r.duration_days),
    maxChannels: Number(r.max_channels),
    maxSourcesPerChannel: Number(r.max_sources_per_channel),
    dailyAiRequests: Number(r.daily_ai_requests),
    dailyPosts: Number(r.daily_posts),
    allowPrivateAi: Number(r.allow_private_ai) !== 0,
    allowDiscussionQa: Number(r.allow_discussion_qa) !== 0,
    sortOrder: Number(r.sort_order),
    isActive: Number(r.is_active) !== 0,
    isDefault: Number(r.is_default) !== 0,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

export interface CreatePlanInput {
  slug: string;
  nameEn: string;
  nameFa: string;
  descriptionEn?: string;
  descriptionFa?: string;
  priceStars: number;
  durationDays: number;
  maxChannels: number;
  maxSourcesPerChannel: number;
  dailyAiRequests: number;
  dailyPosts: number;
  allowPrivateAi?: boolean;
  allowDiscussionQa?: boolean;
  sortOrder?: number;
  isActive?: boolean;
  isDefault?: boolean;
}

export class PlanRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async create(input: CreatePlanInput): Promise<Plan> {
    const now = this.clock.now();
    const res = await this.db.run(
      `INSERT INTO plans (
         slug, name_en, name_fa, description_en, description_fa, price_stars, duration_days,
         max_channels, max_sources_per_channel, daily_ai_requests, daily_posts,
         allow_private_ai, allow_discussion_qa, sort_order, is_active, is_default, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING *`,
      [
        input.slug,
        input.nameEn,
        input.nameFa,
        input.descriptionEn ?? '',
        input.descriptionFa ?? '',
        input.priceStars,
        input.durationDays,
        input.maxChannels,
        input.maxSourcesPerChannel,
        input.dailyAiRequests,
        input.dailyPosts,
        input.allowPrivateAi ? 1 : 0,
        input.allowDiscussionQa ? 1 : 0,
        input.sortOrder ?? 100,
        input.isActive === false ? 0 : 1,
        input.isDefault ? 1 : 0,
        now,
        now,
      ],
    );
    return toPlan(res.rows[0] as unknown as PlanRow);
  }

  async getById(id: number): Promise<Plan | null> {
    const row = await this.db.get<PlanRow>('SELECT * FROM plans WHERE id = ?', [id]);
    return row ? toPlan(row) : null;
  }

  async getBySlug(slug: string): Promise<Plan | null> {
    const row = await this.db.get<PlanRow>('SELECT * FROM plans WHERE slug = ?', [slug]);
    return row ? toPlan(row) : null;
  }

  async getDefaultPlan(): Promise<Plan | null> {
    const row = await this.db.get<PlanRow>(
      'SELECT * FROM plans WHERE is_default = 1 ORDER BY sort_order ASC, id ASC LIMIT 1',
    );
    return row ? toPlan(row) : null;
  }

  async list(onlyActive = false): Promise<Plan[]> {
    const where = onlyActive ? ' WHERE is_active = 1' : '';
    const rows = await this.db.all<PlanRow>(
      `SELECT * FROM plans${where} ORDER BY sort_order ASC, id ASC`,
    );
    return rows.map(toPlan);
  }

  async updateFields(
    id: number,
    patch: Partial<{
      nameEn: string;
      nameFa: string;
      descriptionEn: string;
      descriptionFa: string;
      priceStars: number;
      durationDays: number;
      maxChannels: number;
      maxSourcesPerChannel: number;
      dailyAiRequests: number;
      dailyPosts: number;
      allowPrivateAi: boolean;
      allowDiscussionQa: boolean;
      sortOrder: number;
      isActive: boolean;
    }>,
  ): Promise<Plan | null> {
    const sets: string[] = [];
    const params: SqlValue[] = [];
    const add = (col: string, val: SqlValue) => {
      sets.push(`${col} = ?`);
      params.push(val);
    };
    if (patch.nameEn !== undefined) add('name_en', patch.nameEn);
    if (patch.nameFa !== undefined) add('name_fa', patch.nameFa);
    if (patch.descriptionEn !== undefined) add('description_en', patch.descriptionEn);
    if (patch.descriptionFa !== undefined) add('description_fa', patch.descriptionFa);
    if (patch.priceStars !== undefined) add('price_stars', patch.priceStars);
    if (patch.durationDays !== undefined) add('duration_days', patch.durationDays);
    if (patch.maxChannels !== undefined) add('max_channels', patch.maxChannels);
    if (patch.maxSourcesPerChannel !== undefined)
      add('max_sources_per_channel', patch.maxSourcesPerChannel);
    if (patch.dailyAiRequests !== undefined) add('daily_ai_requests', patch.dailyAiRequests);
    if (patch.dailyPosts !== undefined) add('daily_posts', patch.dailyPosts);
    if (patch.allowPrivateAi !== undefined) add('allow_private_ai', patch.allowPrivateAi ? 1 : 0);
    if (patch.allowDiscussionQa !== undefined)
      add('allow_discussion_qa', patch.allowDiscussionQa ? 1 : 0);
    if (patch.sortOrder !== undefined) add('sort_order', patch.sortOrder);
    if (patch.isActive !== undefined) add('is_active', patch.isActive ? 1 : 0);
    if (sets.length === 0) return this.getById(id);

    add('updated_at', this.clock.now());
    params.push(id);
    const res = await this.db.run(
      `UPDATE plans SET ${sets.join(', ')} WHERE id = ? RETURNING *`,
      params,
    );
    return res.rows[0] ? toPlan(res.rows[0] as unknown as PlanRow) : null;
  }

  async countAll(): Promise<number> {
    const row = await this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM plans');
    return Number(row?.n ?? 0);
  }
}

// ---------------------------------------------------------------------------
// Subscriptions & Daily Usage Counters
// ---------------------------------------------------------------------------

export type SubscriptionStatus = 'active' | 'expired' | 'cancelled' | 'refunded';

export interface Subscription {
  id: number;
  userId: number;
  planId: number;
  status: SubscriptionStatus;
  startedAt: number;
  expiresAt: number | null;
  orderId: number | null;
  createdAt: number;
  updatedAt: number;
}

interface SubRow {
  id: number;
  user_id: number;
  plan_id: number;
  status: SubscriptionStatus;
  started_at: number;
  expires_at: number | null;
  order_id: number | null;
  created_at: number;
  updated_at: number;
}

function toSubscription(r: SubRow): Subscription {
  return {
    id: Number(r.id),
    userId: Number(r.user_id),
    planId: Number(r.plan_id),
    status: r.status,
    startedAt: Number(r.started_at),
    expiresAt: r.expires_at === null ? null : Number(r.expires_at),
    orderId: r.order_id === null ? null : Number(r.order_id),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

export class SubscriptionRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async getActiveForUser(userId: number): Promise<Subscription | null> {
    const now = this.clock.now();
    const row = await this.db.get<SubRow>(
      `SELECT * FROM subscriptions
        WHERE user_id = ? AND status = 'active'
          AND (expires_at IS NULL OR expires_at > ?)
        ORDER BY id DESC LIMIT 1`,
      [userId, now],
    );
    return row ? toSubscription(row) : null;
  }

  async create(input: {
    userId: number;
    planId: number;
    startedAt: number;
    expiresAt: number | null;
    orderId?: number | null;
  }): Promise<Subscription> {
    const now = this.clock.now();
    const res = await this.db.run(
      `INSERT INTO subscriptions (user_id, plan_id, status, started_at, expires_at, order_id, created_at, updated_at)
       VALUES (?, ?, 'active', ?, ?, ?, ?, ?)
       RETURNING *`,
      [
        input.userId,
        input.planId,
        input.startedAt,
        input.expiresAt,
        input.orderId ?? null,
        now,
        now,
      ],
    );
    return toSubscription(res.rows[0] as unknown as SubRow);
  }

  async extend(
    id: number,
    newExpiresAt: number | null,
    orderId?: number | null,
  ): Promise<Subscription | null> {
    const res = await this.db.run(
      `UPDATE subscriptions
          SET expires_at = ?, order_id = COALESCE(?, order_id), updated_at = ?
        WHERE id = ? AND status = 'active'
        RETURNING *`,
      [newExpiresAt, orderId ?? null, this.clock.now(), id],
    );
    return res.rows[0] ? toSubscription(res.rows[0] as unknown as SubRow) : null;
  }

  async cancelActiveForUser(userId: number): Promise<number> {
    const res = await this.db.run(
      `UPDATE subscriptions SET status = 'cancelled', updated_at = ?
        WHERE user_id = ? AND status = 'active'`,
      [this.clock.now(), userId],
    );
    return res.rowsAffected;
  }

  async markRefundedByOrder(orderId: number): Promise<number> {
    const res = await this.db.run(
      `UPDATE subscriptions SET status = 'refunded', updated_at = ?
        WHERE order_id = ? AND status = 'active'`,
      [this.clock.now(), orderId],
    );
    return res.rowsAffected;
  }

  async expireElapsed(): Promise<number> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE subscriptions SET status = 'expired', updated_at = ?
        WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at <= ?`,
      [now, now],
    );
    return res.rowsAffected;
  }

  async countActive(): Promise<number> {
    const now = this.clock.now();
    const row = await this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM subscriptions
        WHERE status = 'active' AND (expires_at IS NULL OR expires_at > ?)`,
      [now],
    );
    return Number(row?.n ?? 0);
  }
}

export type UsageMetric = 'ai_requests' | 'posts_published' | 'qa_answers';

export function utcDayKey(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString().slice(0, 10);
}

export class UsageCounterRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async getUsed(
    userId: number,
    metric: UsageMetric,
    periodKey = utcDayKey(this.clock.now()),
  ): Promise<number> {
    const row = await this.db.get<{ used: number }>(
      'SELECT used FROM usage_counters WHERE user_id = ? AND metric = ? AND period_key = ?',
      [userId, metric, periodKey],
    );
    return Number(row?.used ?? 0);
  }

  /**
   * Atomically increment usage only if `used + amount <= limit` (single statement).
   * Returns `{ allowed: true, used }` or `{ allowed: false, used }`.
   */
  async consumeIfWithinLimit(
    userId: number,
    metric: UsageMetric,
    limit: number,
    amount = 1,
    periodKey = utcDayKey(this.clock.now()),
  ): Promise<{ allowed: boolean; used: number }> {
    if (amount <= 0) throw new Error('Usage amount must be positive');
    if (amount > limit) {
      return { allowed: false, used: await this.getUsed(userId, metric, periodKey) };
    }
    const now = this.clock.now();
    const res = await this.db.run(
      `INSERT INTO usage_counters (user_id, metric, period_key, used, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (user_id, metric, period_key) DO UPDATE
         SET used = usage_counters.used + excluded.used,
             updated_at = excluded.updated_at
       WHERE usage_counters.used + excluded.used <= ?
       RETURNING used`,
      [userId, metric, periodKey, amount, now, limit],
    );
    if (res.rows.length === 0) {
      return { allowed: false, used: await this.getUsed(userId, metric, periodKey) };
    }
    return { allowed: true, used: Number(res.rows[0]!.used) };
  }
}

// ---------------------------------------------------------------------------
// Promo Codes & Redemptions
// ---------------------------------------------------------------------------

export type DiscountType = 'percent' | 'fixed';

export interface PromoCode {
  id: number;
  code: string;
  discountType: DiscountType;
  discountValue: number;
  planId: number | null;
  maxUses: number | null;
  usedCount: number;
  maxUsesPerUser: number;
  expiresAt: number | null;
  isActive: boolean;
  createdAt: number;
  updatedAt: number;
  createdBy: number | null;
}

interface PromoRow {
  id: number;
  code: string;
  discount_type: DiscountType;
  discount_value: number;
  plan_id: number | null;
  max_uses: number | null;
  used_count: number;
  max_uses_per_user: number;
  expires_at: number | null;
  is_active: number;
  created_at: number;
  updated_at: number;
  created_by: number | null;
}

function toPromo(r: PromoRow): PromoCode {
  return {
    id: Number(r.id),
    code: r.code,
    discountType: r.discount_type,
    discountValue: Number(r.discount_value),
    planId: r.plan_id === null ? null : Number(r.plan_id),
    maxUses: r.max_uses === null ? null : Number(r.max_uses),
    usedCount: Number(r.used_count),
    maxUsesPerUser: Number(r.max_uses_per_user),
    expiresAt: r.expires_at === null ? null : Number(r.expires_at),
    isActive: Number(r.is_active) !== 0,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    createdBy: r.created_by === null ? null : Number(r.created_by),
  };
}

export class PromoCodeRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async create(input: {
    code: string;
    discountType: DiscountType;
    discountValue: number;
    planId?: number | null;
    maxUses?: number | null;
    maxUsesPerUser?: number;
    expiresAt?: number | null;
    createdBy: number;
  }): Promise<PromoCode> {
    const now = this.clock.now();
    const res = await this.db.run(
      `INSERT INTO promo_codes (
         code, discount_type, discount_value, plan_id, max_uses, used_count,
         max_uses_per_user, expires_at, is_active, created_at, updated_at, created_by
       ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, 1, ?, ?, ?)
       RETURNING *`,
      [
        input.code.toUpperCase(),
        input.discountType,
        input.discountValue,
        input.planId ?? null,
        input.maxUses ?? null,
        input.maxUsesPerUser ?? 1,
        input.expiresAt ?? null,
        now,
        now,
        input.createdBy,
      ],
    );
    return toPromo(res.rows[0] as unknown as PromoRow);
  }

  async getById(id: number): Promise<PromoCode | null> {
    const row = await this.db.get<PromoRow>('SELECT * FROM promo_codes WHERE id = ?', [id]);
    return row ? toPromo(row) : null;
  }

  async getByCode(code: string): Promise<PromoCode | null> {
    const row = await this.db.get<PromoRow>('SELECT * FROM promo_codes WHERE code = ?', [
      code.trim().toUpperCase(),
    ]);
    return row ? toPromo(row) : null;
  }

  async list(page = 1, pageSize = 6): Promise<PageResult<PromoCode>> {
    const countRow = await this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM promo_codes');
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<PromoRow>(
      'SELECT * FROM promo_codes ORDER BY id DESC LIMIT ? OFFSET ?',
      [pageSize, norm.offset],
    );
    return {
      items: rows.map(toPromo),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  async setActive(id: number, active: boolean): Promise<PromoCode | null> {
    const res = await this.db.run(
      'UPDATE promo_codes SET is_active = ?, updated_at = ? WHERE id = ? RETURNING *',
      [active ? 1 : 0, this.clock.now(), id],
    );
    return res.rows[0] ? toPromo(res.rows[0] as unknown as PromoRow) : null;
  }

  async countUserRedemptions(promoId: number, userId: number): Promise<number> {
    const row = await this.db.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM promo_redemptions WHERE promo_id = ? AND user_id = ?',
      [promoId, userId],
    );
    return Number(row?.n ?? 0);
  }

  /** Atomically claim one global use slot if active, unexpired, and below max_uses. */
  async incrementUsedAtomic(promoId: number): Promise<boolean> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE promo_codes
          SET used_count = used_count + 1, updated_at = ?
        WHERE id = ?
          AND is_active = 1
          AND (expires_at IS NULL OR expires_at > ?)
          AND (max_uses IS NULL OR used_count < max_uses)`,
      [now, promoId, now],
    );
    return res.rowsAffected === 1;
  }

  async decrementUsedSafe(promoId: number): Promise<void> {
    await this.db.run(
      'UPDATE promo_codes SET used_count = CASE WHEN used_count > 0 THEN used_count - 1 ELSE 0 END, updated_at = ? WHERE id = ?',
      [this.clock.now(), promoId],
    );
  }

  async recordRedemption(
    promoId: number,
    userId: number,
    orderId: number,
    discountAmount: number,
  ): Promise<boolean> {
    const res = await this.db.run(
      `INSERT INTO promo_redemptions (promo_id, user_id, order_id, discount_amount, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (order_id) DO NOTHING`,
      [promoId, userId, orderId, discountAmount, this.clock.now()],
    );
    return res.rowsAffected === 1;
  }
}

// ---------------------------------------------------------------------------
// Payment Orders
// ---------------------------------------------------------------------------

export type OrderKind = 'plan_purchase' | 'wallet_topup';
export type PaymentMethod = 'stars' | 'wallet' | 'manual_receipt';
export type OrderStatus = 'pending' | 'paid' | 'refunded' | 'cancelled';
export type RefundDestination = 'wallet' | 'stars';

export interface PaymentOrder {
  id: number;
  userId: number;
  kind: OrderKind;
  method: PaymentMethod;
  planId: number | null;
  promoCodeId: number | null;
  originalAmount: number;
  discountAmount: number;
  finalAmount: number;
  currency: string;
  status: OrderStatus;
  invoicePayload: string;
  telegramPaymentChargeId: string | null;
  providerPaymentChargeId: string | null;
  paidAt: number | null;
  refundedAt: number | null;
  refundedBy: number | null;
  refundDestination: RefundDestination | null;
  createdAt: number;
  updatedAt: number;
}

interface OrderRow {
  id: number;
  user_id: number;
  kind: OrderKind;
  method: PaymentMethod;
  plan_id: number | null;
  promo_code_id: number | null;
  original_amount: number;
  discount_amount: number;
  final_amount: number;
  currency: string;
  status: OrderStatus;
  invoice_payload: string;
  telegram_payment_charge_id: string | null;
  provider_payment_charge_id: string | null;
  paid_at: number | null;
  refunded_at: number | null;
  refunded_by: number | null;
  refund_destination: RefundDestination | null;
  created_at: number;
  updated_at: number;
}

function toOrder(r: OrderRow): PaymentOrder {
  return {
    id: Number(r.id),
    userId: Number(r.user_id),
    kind: r.kind,
    method: r.method,
    planId: r.plan_id === null ? null : Number(r.plan_id),
    promoCodeId: r.promo_code_id === null ? null : Number(r.promo_code_id),
    originalAmount: Number(r.original_amount),
    discountAmount: Number(r.discount_amount),
    finalAmount: Number(r.final_amount),
    currency: r.currency,
    status: r.status,
    invoicePayload: r.invoice_payload,
    telegramPaymentChargeId: r.telegram_payment_charge_id,
    providerPaymentChargeId: r.provider_payment_charge_id,
    paidAt: r.paid_at === null ? null : Number(r.paid_at),
    refundedAt: r.refunded_at === null ? null : Number(r.refunded_at),
    refundedBy: r.refunded_by === null ? null : Number(r.refunded_by),
    refundDestination: r.refund_destination,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

export class PaymentOrderRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async create(input: {
    userId: number;
    kind: OrderKind;
    method: PaymentMethod;
    planId?: number | null;
    promoCodeId?: number | null;
    originalAmount: number;
    discountAmount: number;
    finalAmount: number;
    currency?: string;
    invoicePayload: string;
    status?: OrderStatus;
  }): Promise<PaymentOrder> {
    const now = this.clock.now();
    const status = input.status ?? 'pending';
    const paidAt = status === 'paid' ? now : null;
    const res = await this.db.run(
      `INSERT INTO payment_orders (
         user_id, kind, method, plan_id, promo_code_id, original_amount, discount_amount,
         final_amount, currency, status, invoice_payload, paid_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING *`,
      [
        input.userId,
        input.kind,
        input.method,
        input.planId ?? null,
        input.promoCodeId ?? null,
        input.originalAmount,
        input.discountAmount,
        input.finalAmount,
        input.currency ?? 'XTR',
        status,
        input.invoicePayload,
        paidAt,
        now,
        now,
      ],
    );
    return toOrder(res.rows[0] as unknown as OrderRow);
  }

  async getById(id: number): Promise<PaymentOrder | null> {
    const row = await this.db.get<OrderRow>('SELECT * FROM payment_orders WHERE id = ?', [id]);
    return row ? toOrder(row) : null;
  }

  async getByPayload(payload: string): Promise<PaymentOrder | null> {
    const row = await this.db.get<OrderRow>(
      'SELECT * FROM payment_orders WHERE invoice_payload = ?',
      [payload],
    );
    return row ? toOrder(row) : null;
  }

  /** Atomically transition pending -> paid. Returns null if already paid/cancelled. */
  async markPaidAtomic(
    id: number,
    telegramChargeId: string | null,
    providerChargeId: string | null,
  ): Promise<PaymentOrder | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE payment_orders
          SET status = 'paid',
              telegram_payment_charge_id = COALESCE(?, telegram_payment_charge_id),
              provider_payment_charge_id = COALESCE(?, provider_payment_charge_id),
              paid_at = ?,
              updated_at = ?
        WHERE id = ? AND status = 'pending'
        RETURNING *`,
      [telegramChargeId, providerChargeId, now, now, id],
    );
    return res.rows[0] ? toOrder(res.rows[0] as unknown as OrderRow) : null;
  }

  /** Atomically transition paid -> refunded. Returns null if not paid / already refunded. */
  async markRefundedAtomic(
    id: number,
    actorId: number,
    destination: RefundDestination,
  ): Promise<PaymentOrder | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE payment_orders
          SET status = 'refunded', refunded_at = ?, refunded_by = ?, refund_destination = ?, updated_at = ?
        WHERE id = ? AND status = 'paid'
        RETURNING *`,
      [now, actorId, destination, now, id],
    );
    return res.rows[0] ? toOrder(res.rows[0] as unknown as OrderRow) : null;
  }

  async listByUser(userId: number, page = 1, pageSize = 6): Promise<PageResult<PaymentOrder>> {
    const countRow = await this.db.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM payment_orders WHERE user_id = ?',
      [userId],
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<OrderRow>(
      'SELECT * FROM payment_orders WHERE user_id = ? ORDER BY id DESC LIMIT ? OFFSET ?',
      [userId, pageSize, norm.offset],
    );
    return {
      items: rows.map(toOrder),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  async listAll(
    statusFilter: 'all' | OrderStatus = 'paid',
    page = 1,
    pageSize = 6,
  ): Promise<PageResult<PaymentOrder>> {
    const where = statusFilter === 'all' ? '' : ' WHERE status = ?';
    const params: SqlValue[] = statusFilter === 'all' ? [] : [statusFilter];
    const countRow = await this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM payment_orders${where}`,
      params,
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<OrderRow>(
      `SELECT * FROM payment_orders${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, norm.offset],
    );
    return {
      items: rows.map(toOrder),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  async revenueSummary(): Promise<{ paidCount: number; paidTotal: number; refundedCount: number }> {
    const row = await this.db.get<{
      paid_count: number;
      paid_total: number;
      refunded_count: number;
    }>(
      `SELECT COALESCE(SUM(CASE WHEN status = 'paid' THEN 1 ELSE 0 END), 0) AS paid_count,
              COALESCE(SUM(CASE WHEN status = 'paid' THEN final_amount ELSE 0 END), 0) AS paid_total,
              COALESCE(SUM(CASE WHEN status = 'refunded' THEN 1 ELSE 0 END), 0) AS refunded_count
         FROM payment_orders`,
    );
    return {
      paidCount: Number(row?.paid_count ?? 0),
      paidTotal: Number(row?.paid_total ?? 0),
      refundedCount: Number(row?.refunded_count ?? 0),
    };
  }
}

// ---------------------------------------------------------------------------
// Optional Manual Payment Receipts (Off by Default)
// ---------------------------------------------------------------------------

export type ReceiptStatus = 'pending' | 'approved' | 'rejected';

export interface PaymentReceipt {
  id: number;
  userId: number;
  planId: number | null;
  promoCodeId: number | null;
  amount: number;
  fileId: string | null;
  referenceText: string;
  status: ReceiptStatus;
  reviewedBy: number | null;
  reviewNote: string | null;
  reviewedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

interface ReceiptRow {
  id: number;
  user_id: number;
  plan_id: number | null;
  promo_code_id: number | null;
  amount: number;
  file_id: string | null;
  reference_text: string;
  status: ReceiptStatus;
  reviewed_by: number | null;
  review_note: string | null;
  reviewed_at: number | null;
  created_at: number;
  updated_at: number;
}

function toReceipt(r: ReceiptRow): PaymentReceipt {
  return {
    id: Number(r.id),
    userId: Number(r.user_id),
    planId: r.plan_id === null ? null : Number(r.plan_id),
    promoCodeId: r.promo_code_id === null ? null : Number(r.promo_code_id),
    amount: Number(r.amount),
    fileId: r.file_id,
    referenceText: r.reference_text,
    status: r.status,
    reviewedBy: r.reviewed_by === null ? null : Number(r.reviewed_by),
    reviewNote: r.review_note,
    reviewedAt: r.reviewed_at === null ? null : Number(r.reviewed_at),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

export class PaymentReceiptRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  async create(input: {
    userId: number;
    planId?: number | null;
    promoCodeId?: number | null;
    amount: number;
    fileId?: string | null;
    referenceText: string;
  }): Promise<PaymentReceipt> {
    const now = this.clock.now();
    const res = await this.db.run(
      `INSERT INTO payment_receipts (
         user_id, plan_id, promo_code_id, amount, file_id, reference_text, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
       RETURNING *`,
      [
        input.userId,
        input.planId ?? null,
        input.promoCodeId ?? null,
        input.amount,
        input.fileId ?? null,
        input.referenceText,
        now,
        now,
      ],
    );
    return toReceipt(res.rows[0] as unknown as ReceiptRow);
  }

  async getById(id: number): Promise<PaymentReceipt | null> {
    const row = await this.db.get<ReceiptRow>('SELECT * FROM payment_receipts WHERE id = ?', [id]);
    return row ? toReceipt(row) : null;
  }

  /** Atomic review transition: pending -> approved | rejected (prevents double-approval). */
  async reviewAtomic(
    id: number,
    nextStatus: 'approved' | 'rejected',
    reviewerId: number,
    reviewNote: string | null,
  ): Promise<PaymentReceipt | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE payment_receipts
          SET status = ?, reviewed_by = ?, review_note = ?, reviewed_at = ?, updated_at = ?
        WHERE id = ? AND status = 'pending'
        RETURNING *`,
      [nextStatus, reviewerId, reviewNote, now, now, id],
    );
    return res.rows[0] ? toReceipt(res.rows[0] as unknown as ReceiptRow) : null;
  }

  async listByUser(userId: number, page = 1, pageSize = 6): Promise<PageResult<PaymentReceipt>> {
    const countRow = await this.db.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM payment_receipts WHERE user_id = ?',
      [userId],
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<ReceiptRow>(
      'SELECT * FROM payment_receipts WHERE user_id = ? ORDER BY id DESC LIMIT ? OFFSET ?',
      [userId, pageSize, norm.offset],
    );
    return {
      items: rows.map(toReceipt),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  async listAll(
    filter: 'all' | ReceiptStatus = 'pending',
    page = 1,
    pageSize = 6,
  ): Promise<PageResult<PaymentReceipt>> {
    const where = filter === 'all' ? '' : ' WHERE status = ?';
    const params: SqlValue[] = filter === 'all' ? [] : [filter];
    const countRow = await this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM payment_receipts${where}`,
      params,
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<ReceiptRow>(
      `SELECT * FROM payment_receipts${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, norm.offset],
    );
    return {
      items: rows.map(toReceipt),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  async countPendingByUser(userId: number): Promise<number> {
    const row = await this.db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM payment_receipts WHERE user_id = ? AND status = 'pending'",
      [userId],
    );
    return Number(row?.n ?? 0);
  }

  async countPending(): Promise<number> {
    const row = await this.db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM payment_receipts WHERE status = 'pending'",
    );
    return Number(row?.n ?? 0);
  }
}

// ---------------------------------------------------------------------------
// Referral Rewards
// ---------------------------------------------------------------------------

export interface ReferralReward {
  id: number;
  referrerId: number;
  referredUserId: number;
  orderId: number | null;
  rewardAmount: number;
  createdAt: number;
}

export class ReferralRewardRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  /** Atomically claim the one-time referral reward for a referred user. Returns null if already awarded. */
  async claimOnce(
    referrerId: number,
    referredUserId: number,
    orderId: number | null,
    rewardAmount: number,
  ): Promise<ReferralReward | null> {
    const res = await this.db.run(
      `INSERT INTO referral_rewards (referrer_id, referred_user_id, order_id, reward_amount, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (referred_user_id) DO NOTHING
       RETURNING *`,
      [referrerId, referredUserId, orderId, rewardAmount, this.clock.now()],
    );
    const r = res.rows[0] as
      | {
          id: number;
          referrer_id: number;
          referred_user_id: number;
          order_id: number | null;
          reward_amount: number;
          created_at: number;
        }
      | undefined;
    if (!r) return null;
    return {
      id: Number(r.id),
      referrerId: Number(r.referrer_id),
      referredUserId: Number(r.referred_user_id),
      orderId: r.order_id === null ? null : Number(r.order_id),
      rewardAmount: Number(r.reward_amount),
      createdAt: Number(r.created_at),
    };
  }

  async statsForReferrer(
    referrerId: number,
  ): Promise<{ rewardedCount: number; totalEarned: number }> {
    const row = await this.db.get<{ cnt: number; total: number }>(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(reward_amount), 0) AS total
         FROM referral_rewards WHERE referrer_id = ?`,
      [referrerId],
    );
    return {
      rewardedCount: Number(row?.cnt ?? 0),
      totalEarned: Number(row?.total ?? 0),
    };
  }
}
