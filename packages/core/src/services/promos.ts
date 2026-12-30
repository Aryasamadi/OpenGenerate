import type { Clock } from '../ports.js';
import type {
  DiscountType,
  PromoCode,
  PromoCodeRepository,
} from '../storage/phase2-repositories.js';
import type { AuditRepository, PageResult } from '../storage/repositories.js';
import { DomainError } from './errors.js';
import type { UserManagementService } from './user-management.js';

const VALID_CODE = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;

export interface EvaluatedPromo {
  promo: PromoCode;
  originalAmount: number;
  discountAmount: number;
  finalAmount: number;
}

export function computePromoDiscount(originalAmount: number, promo: PromoCode): number {
  if (originalAmount <= 0) return 0;
  if (promo.discountType === 'percent') {
    const pct = Math.min(100, Math.max(0, promo.discountValue));
    return Math.min(originalAmount, Math.floor((originalAmount * pct) / 100));
  }
  return Math.min(originalAmount, Math.max(0, promo.discountValue));
}

export class PromoService {
  constructor(
    private readonly promos: PromoCodeRepository,
    private readonly audit: AuditRepository,
    private readonly clock: Clock,
    private readonly userMgmt: UserManagementService,
  ) {}

  async listPromos(actorId: number, page = 1, pageSize = 6): Promise<PageResult<PromoCode>> {
    await this.userMgmt.assertSuperAdmin(actorId);
    return this.promos.list(page, pageSize);
  }

  async getPromo(actorId: number, promoId: number): Promise<PromoCode> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const p = await this.promos.getById(promoId);
    if (!p) throw new DomainError('NOT_FOUND', `Promo code #${promoId} not found.`);
    return p;
  }

  async createPromo(
    actorId: number,
    input: {
      code: string;
      discountType: DiscountType;
      discountValue: number;
      planId?: number | null;
      maxUses?: number | null;
      maxUsesPerUser?: number;
      expiresAt?: number | null;
    },
  ): Promise<PromoCode> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const code = input.code.trim().toUpperCase();
    if (!VALID_CODE.test(code)) {
      throw new DomainError(
        'VALIDATION',
        'Promo code must be 3–32 uppercase letters, digits, hyphens, or underscores.',
      );
    }
    if (input.discountType !== 'percent' && input.discountType !== 'fixed') {
      throw new DomainError('VALIDATION', 'Discount type must be "percent" or "fixed".');
    }
    if (!Number.isSafeInteger(input.discountValue) || input.discountValue <= 0) {
      throw new DomainError('VALIDATION', 'Discount value must be a positive integer.');
    }
    if (input.discountType === 'percent' && input.discountValue > 100) {
      throw new DomainError('VALIDATION', 'Percentage discount cannot exceed 100%.');
    }
    if (
      input.maxUses !== undefined &&
      input.maxUses !== null &&
      (!Number.isSafeInteger(input.maxUses) || input.maxUses <= 0)
    ) {
      throw new DomainError('VALIDATION', 'maxUses must be a positive integer.');
    }

    const existing = await this.promos.getByCode(code);
    if (existing) throw new DomainError('CONFLICT', `Promo code "${code}" already exists.`);

    const created = await this.promos.create({
      code,
      discountType: input.discountType,
      discountValue: input.discountValue,
      planId: input.planId ?? null,
      maxUses: input.maxUses ?? null,
      maxUsesPerUser: input.maxUsesPerUser ?? 1,
      expiresAt: input.expiresAt ?? null,
      createdBy: actorId,
    });
    await this.audit.record({
      actorId,
      action: 'promo.created',
      targetType: 'promo_code',
      targetId: String(created.id),
      details: {
        code: created.code,
        discountType: created.discountType,
        discountValue: created.discountValue,
        maxUses: created.maxUses,
      },
    });
    return created;
  }

  async setActive(actorId: number, promoId: number, active: boolean): Promise<PromoCode> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const updated = await this.promos.setActive(promoId, active);
    if (!updated) throw new DomainError('NOT_FOUND', `Promo code #${promoId} not found.`);
    await this.audit.record({
      actorId,
      action: active ? 'promo.enabled' : 'promo.disabled',
      targetType: 'promo_code',
      targetId: String(promoId),
      details: { code: updated.code },
    });
    return updated;
  }

  /** Validate promo eligibility and compute final discounted amount. */
  async evaluateForUser(
    rawCode: string,
    userId: number,
    planId: number | null,
    originalAmount: number,
  ): Promise<EvaluatedPromo> {
    const promo = await this.promos.getByCode(rawCode);
    if (!promo?.isActive) {
      throw new DomainError('NOT_FOUND', 'Promo code is invalid or inactive.');
    }
    const now = this.clock.now();
    if (promo.expiresAt !== null && promo.expiresAt <= now) {
      throw new DomainError('CONFLICT', 'This promo code has expired.');
    }
    if (promo.planId !== null && promo.planId !== planId) {
      throw new DomainError('CONFLICT', 'This promo code is not valid for the selected plan.');
    }
    if (promo.maxUses !== null && promo.usedCount >= promo.maxUses) {
      throw new DomainError('CONFLICT', 'This promo code has reached its redemption limit.');
    }
    const userUses = await this.promos.countUserRedemptions(promo.id, userId);
    if (userUses >= promo.maxUsesPerUser) {
      throw new DomainError('CONFLICT', 'You have already used this promo code.');
    }

    const discountAmount = computePromoDiscount(originalAmount, promo);
    return {
      promo,
      originalAmount,
      discountAmount,
      finalAmount: Math.max(0, originalAmount - discountAmount),
    };
  }

  async claimRedemption(
    promoId: number,
    userId: number,
    orderId: number,
    discountAmount: number,
  ): Promise<boolean> {
    const recorded = await this.promos.recordRedemption(promoId, userId, orderId, discountAmount);
    if (!recorded) return false;
    const incremented = await this.promos.incrementUsedAtomic(promoId);
    return incremented;
  }

  async reserveGlobalSlot(promoId: number): Promise<boolean> {
    return this.promos.incrementUsedAtomic(promoId);
  }

  async releaseGlobalSlot(promoId: number): Promise<void> {
    await this.promos.decrementUsedSafe(promoId);
  }

  async recordOrderRedemption(
    promoId: number,
    userId: number,
    orderId: number,
    discountAmount: number,
  ): Promise<boolean> {
    return this.promos.recordRedemption(promoId, userId, orderId, discountAmount);
  }

  async isPromoStillAvailable(promoId: number): Promise<boolean> {
    const promo = await this.promos.getById(promoId);
    if (!promo?.isActive) return false;
    if (promo.expiresAt !== null && promo.expiresAt <= this.clock.now()) return false;
    if (promo.maxUses !== null && promo.usedCount >= promo.maxUses) return false;
    return true;
  }
}
