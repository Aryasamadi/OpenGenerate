import type { ReferralRewardRepository } from '../storage/phase2-repositories.js';
import type {
  AuditRepository,
  SettingsRepository,
  UserRepository,
} from '../storage/repositories.js';
import { DomainError } from './errors.js';
import type { UserManagementService } from './user-management.js';
import type { WalletService } from './wallet.js';

const REFERRAL_CONFIG_KEY = 'referral_config';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface ReferralConfig {
  enabled: boolean;
  /** Percentage of the referred user's first qualifying paid order granted to referrer (0–50). */
  rewardPercent: number;
  /** Flat credit bonus added on first qualifying paid order (>= 0). */
  fixedBonus: number;
  /** Minimum final paid amount required to trigger the referral reward. */
  minOrderAmount: number;
}

const DEFAULT_REFERRAL_CONFIG: ReferralConfig = {
  enabled: true,
  rewardPercent: 10,
  fixedBonus: 10,
  minOrderAmount: 50,
};

export interface ReferralStats {
  code: string;
  invitedCount: number;
  rewardedCount: number;
  totalEarned: number;
  config: ReferralConfig;
}

function generateReferralCode(length = 8): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) {
    out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  }
  return out;
}

export class ReferralService {
  constructor(
    private readonly users: UserRepository,
    private readonly rewards: ReferralRewardRepository,
    private readonly wallet: WalletService,
    private readonly settings: SettingsRepository,
    private readonly audit: AuditRepository,
    private readonly userMgmt: UserManagementService,
  ) {}

  async getConfig(): Promise<ReferralConfig> {
    const saved = await this.settings.get<Partial<ReferralConfig>>(REFERRAL_CONFIG_KEY);
    return {
      enabled: saved?.enabled ?? DEFAULT_REFERRAL_CONFIG.enabled,
      rewardPercent: saved?.rewardPercent ?? DEFAULT_REFERRAL_CONFIG.rewardPercent,
      fixedBonus: saved?.fixedBonus ?? DEFAULT_REFERRAL_CONFIG.fixedBonus,
      minOrderAmount: saved?.minOrderAmount ?? DEFAULT_REFERRAL_CONFIG.minOrderAmount,
    };
  }

  async updateConfig(actorId: number, patch: Partial<ReferralConfig>): Promise<ReferralConfig> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const cur = await this.getConfig();
    const next: ReferralConfig = {
      enabled: patch.enabled ?? cur.enabled,
      rewardPercent: patch.rewardPercent ?? cur.rewardPercent,
      fixedBonus: patch.fixedBonus ?? cur.fixedBonus,
      minOrderAmount: patch.minOrderAmount ?? cur.minOrderAmount,
    };
    if (
      !Number.isSafeInteger(next.rewardPercent) ||
      next.rewardPercent < 0 ||
      next.rewardPercent > 50
    ) {
      throw new DomainError('VALIDATION', 'Referral rewardPercent must be 0–50.');
    }
    if (!Number.isSafeInteger(next.fixedBonus) || next.fixedBonus < 0) {
      throw new DomainError('VALIDATION', 'Referral fixedBonus must be >= 0.');
    }
    if (!Number.isSafeInteger(next.minOrderAmount) || next.minOrderAmount < 0) {
      throw new DomainError('VALIDATION', 'Referral minOrderAmount must be >= 0.');
    }
    await this.settings.set(REFERRAL_CONFIG_KEY, next, actorId);
    await this.audit.record({
      actorId,
      action: 'referral.config_updated',
      targetType: 'setting',
      targetId: REFERRAL_CONFIG_KEY,
      details: next as unknown as Record<string, unknown>,
    });
    return next;
  }

  async getOrCreateCode(userId: number): Promise<string> {
    return this.users.ensureReferralCode(userId, () => generateReferralCode(8));
  }

  /**
   * Bind a referrer from `/start ref_<CODE>` once.
   * Rejects self-referrals, unknown codes, and 2-node circular referrals silently.
   */
  async attributeFromStartParam(userId: number, startParam: string): Promise<number | null> {
    const trimmed = startParam.trim();
    if (!trimmed.toLowerCase().startsWith('ref_')) return null;
    const code = trimmed.slice(4).trim().toUpperCase();
    if (!code) return null;

    const user = await this.users.getById(userId);
    if (!user || user.referredBy !== null) return null;

    const referrer = await this.users.getByReferralCode(code);
    if (!referrer || referrer.id === userId || referrer.isBanned) return null;
    if (referrer.referredBy === userId) return null; // prevent A <-> B loop

    const bound = await this.users.setReferredByOnce(userId, referrer.id);
    if (!bound) return null;

    await this.audit.record({
      actorId: userId,
      action: 'referral.attributed',
      targetType: 'user',
      targetId: String(referrer.id),
      details: { code },
    });
    return referrer.id;
  }

  async getStats(userId: number): Promise<ReferralStats> {
    const [code, invitedCount, rewardStats, config] = await Promise.all([
      this.getOrCreateCode(userId),
      this.users.countReferredBy(userId),
      this.rewards.statsForReferrer(userId),
      this.getConfig(),
    ]);
    return {
      code,
      invitedCount,
      rewardedCount: rewardStats.rewardedCount,
      totalEarned: rewardStats.totalEarned,
      config,
    };
  }

  /**
   * Grant a one-time referral reward to the buyer's referrer on their first qualifying paid order.
   * Idempotent and race-safe via UNIQUE(referred_user_id) + wallet idempotency_key.
   */
  async grantFirstPurchaseReward(
    buyerUserId: number,
    orderId: number,
    finalAmount: number,
  ): Promise<{ referrerId: number; rewardAmount: number } | null> {
    const config = await this.getConfig();
    if (!config.enabled || finalAmount < config.minOrderAmount) return null;

    const buyer = await this.users.getById(buyerUserId);
    if (!buyer?.referredBy) return null;

    const referrer = await this.users.getById(buyer.referredBy);
    if (!referrer || referrer.isBanned) return null;

    const rewardAmount = config.fixedBonus + Math.floor((finalAmount * config.rewardPercent) / 100);
    if (rewardAmount <= 0) return null;

    const claimed = await this.rewards.claimOnce(referrer.id, buyerUserId, orderId, rewardAmount);
    if (!claimed) return null;

    await this.wallet.credit(
      referrer.id,
      rewardAmount,
      'referral_reward',
      `ref_reward:${buyerUserId}`,
      {
        refType: 'order',
        refId: String(orderId),
        note: `Referral reward from user #${buyerUserId}`,
      },
    );

    await this.audit.record({
      actorId: null,
      action: 'referral.reward_granted',
      targetType: 'user',
      targetId: String(referrer.id),
      details: { buyerUserId, orderId, rewardAmount },
    });

    return { referrerId: referrer.id, rewardAmount };
  }
}
