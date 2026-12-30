import type { Clock } from '../ports.js';
import type {
  CreatePlanInput,
  Plan,
  PlanRepository,
  Subscription,
  SubscriptionRepository,
  UsageCounterRepository,
  UsageMetric,
} from '../storage/phase2-repositories.js';
import type { AuditRepository } from '../storage/repositories.js';
import { DomainError } from './errors.js';
import type { UserManagementService } from './user-management.js';

const VALID_SLUG = /^[a-z0-9][a-z0-9_-]{1,31}$/;

const STARTER_PLANS: readonly CreatePlanInput[] = [
  {
    slug: 'free',
    nameEn: 'Free',
    nameFa: 'رایگان',
    descriptionEn: 'Get started with 1 Telegram channel and essential automation.',
    descriptionFa: 'شروع کار با ۱ کانال تلگرام و امکانات پایه خودکارسازی.',
    priceStars: 0,
    durationDays: 0,
    maxChannels: 1,
    maxSourcesPerChannel: 3,
    dailyAiRequests: 15,
    dailyPosts: 10,
    allowPrivateAi: false,
    allowDiscussionQa: false,
    sortOrder: 10,
    isActive: true,
    isDefault: true,
  },
  {
    slug: 'pro',
    nameEn: 'Pro',
    nameFa: 'حرفه‌ای',
    descriptionEn: 'Up to 5 channels, private AI providers (BYOK), and discussion Q&A.',
    descriptionFa: 'تا ۵ کانال، امکان اتصال کلید AI اختصاصی و پاسخ‌گویی هوشمند در گروه بحث.',
    priceStars: 250,
    durationDays: 30,
    maxChannels: 5,
    maxSourcesPerChannel: 15,
    dailyAiRequests: 200,
    dailyPosts: 100,
    allowPrivateAi: true,
    allowDiscussionQa: true,
    sortOrder: 20,
    isActive: true,
    isDefault: false,
  },
  {
    slug: 'business',
    nameEn: 'Business',
    nameFa: 'سازمانی',
    descriptionEn: 'High-volume publishing for up to 20 channels with full AI & Q&A access.',
    descriptionFa: 'انتشار پرحجم تا ۲۰ کانال با سقف بالای هوش مصنوعی و پرسش‌وپاسخ.',
    priceStars: 750,
    durationDays: 30,
    maxChannels: 20,
    maxSourcesPerChannel: 50,
    dailyAiRequests: 1000,
    dailyPosts: 500,
    allowPrivateAi: true,
    allowDiscussionQa: true,
    sortOrder: 30,
    isActive: true,
    isDefault: false,
  },
];

export interface UserEntitlements {
  plan: Plan;
  subscription: Subscription | null;
  usageToday: {
    aiRequests: number;
    postsPublished: number;
    qaAnswers: number;
  };
}

export class PlanService {
  constructor(
    private readonly plans: PlanRepository,
    private readonly subs: SubscriptionRepository,
    private readonly usage: UsageCounterRepository,
    private readonly audit: AuditRepository,
    private readonly clock: Clock,
    private readonly userMgmt: UserManagementService,
  ) {}

  /** Idempotently seed starter plans if the plans table is empty. */
  async ensureDefaultPlans(): Promise<void> {
    if ((await this.plans.countAll()) > 0) return;
    for (const p of STARTER_PLANS) {
      try {
        await this.plans.create(p);
      } catch {
        // Safe under concurrent cold starts on unique slug.
      }
    }
  }

  async listPublicPlans(): Promise<Plan[]> {
    await this.ensureDefaultPlans();
    return this.plans.list(true);
  }

  async listAllPlans(actorId: number): Promise<Plan[]> {
    await this.userMgmt.assertSuperAdmin(actorId);
    await this.ensureDefaultPlans();
    return this.plans.list(false);
  }

  async getPlan(planId: number): Promise<Plan> {
    await this.ensureDefaultPlans();
    const plan = await this.plans.getById(planId);
    if (!plan) throw new DomainError('NOT_FOUND', `Plan #${planId} not found.`);
    return plan;
  }

  async createPlan(actorId: number, input: CreatePlanInput): Promise<Plan> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const slug = input.slug.trim().toLowerCase();
    if (!VALID_SLUG.test(slug)) {
      throw new DomainError(
        'VALIDATION',
        'Plan slug must be 2–32 lowercase letters, digits, hyphens, or underscores.',
      );
    }
    if (!input.nameEn.trim() || !input.nameFa.trim()) {
      throw new DomainError('VALIDATION', 'Both English and Persian plan names are required.');
    }
    validatePlanNumbers(input);

    const existing = await this.plans.getBySlug(slug);
    if (existing) throw new DomainError('CONFLICT', `Plan slug "${slug}" already exists.`);

    const created = await this.plans.create({
      ...input,
      slug,
      nameEn: input.nameEn.trim(),
      nameFa: input.nameFa.trim(),
      descriptionEn: (input.descriptionEn ?? '').trim(),
      descriptionFa: (input.descriptionFa ?? '').trim(),
    });
    await this.audit.record({
      actorId,
      action: 'plan.created',
      targetType: 'plan',
      targetId: String(created.id),
      details: { slug: created.slug, priceStars: created.priceStars },
    });
    return created;
  }

  async updatePlan(
    actorId: number,
    planId: number,
    patch: Parameters<PlanRepository['updateFields']>[1],
  ): Promise<Plan> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const existing = await this.plans.getById(planId);
    if (!existing) throw new DomainError('NOT_FOUND', `Plan #${planId} not found.`);
    if (existing.isDefault && patch.isActive === false) {
      throw new DomainError('CONFLICT', 'Cannot deactivate the default Free plan.');
    }
    validatePlanNumbers({
      priceStars: patch.priceStars ?? existing.priceStars,
      durationDays: patch.durationDays ?? existing.durationDays,
      maxChannels: patch.maxChannels ?? existing.maxChannels,
      maxSourcesPerChannel: patch.maxSourcesPerChannel ?? existing.maxSourcesPerChannel,
      dailyAiRequests: patch.dailyAiRequests ?? existing.dailyAiRequests,
      dailyPosts: patch.dailyPosts ?? existing.dailyPosts,
    });

    const updated = await this.plans.updateFields(planId, patch);
    await this.audit.record({
      actorId,
      action: 'plan.updated',
      targetType: 'plan',
      targetId: String(planId),
      details: patch as Record<string, unknown>,
    });
    return updated!;
  }

  /** Activate or extend a subscription for a user. */
  async activatePlanForUser(
    userId: number,
    planId: number,
    orderId: number | null = null,
  ): Promise<Subscription> {
    const plan = await this.getPlan(planId);
    const now = this.clock.now();
    const durationSec = plan.durationDays > 0 ? plan.durationDays * 86_400 : null;

    const current = await this.subs.getActiveForUser(userId);
    if (
      current &&
      current.planId === plan.id &&
      durationSec !== null &&
      current.expiresAt !== null
    ) {
      const base = Math.max(now, current.expiresAt);
      const extended = await this.subs.extend(current.id, base + durationSec, orderId);
      if (extended) return extended;
    }

    if (current) {
      await this.subs.cancelActiveForUser(userId);
    }

    return this.subs.create({
      userId,
      planId: plan.id,
      startedAt: now,
      expiresAt: durationSec === null ? null : now + durationSec,
      orderId,
    });
  }

  async getUserEntitlements(userId: number): Promise<UserEntitlements> {
    await this.ensureDefaultPlans();
    const sub = await this.subs.getActiveForUser(userId);
    let plan: Plan | null = sub ? await this.plans.getById(sub.planId) : null;
    if (!plan) {
      plan = (await this.plans.getDefaultPlan()) ?? (await this.plans.list(false))[0] ?? null;
    }
    if (!plan) {
      throw new Error('No subscription plans configured');
    }

    const [aiRequests, postsPublished, qaAnswers] = await Promise.all([
      this.usage.getUsed(userId, 'ai_requests'),
      this.usage.getUsed(userId, 'posts_published'),
      this.usage.getUsed(userId, 'qa_answers'),
    ]);

    return {
      plan,
      subscription: sub,
      usageToday: { aiRequests, postsPublished, qaAnswers },
    };
  }

  /** Atomically consume daily quota according to the user's effective plan. */
  async consumeDailyQuota(
    userId: number,
    metric: UsageMetric,
    amount = 1,
  ): Promise<{ allowed: boolean; used: number; limit: number }> {
    const ent = await this.getUserEntitlements(userId);
    let limit: number;
    switch (metric) {
      case 'ai_requests':
        limit = ent.plan.dailyAiRequests;
        break;
      case 'posts_published':
        limit = ent.plan.dailyPosts;
        break;
      case 'qa_answers':
        limit = ent.plan.allowDiscussionQa ? ent.plan.dailyAiRequests : 0;
        break;
    }
    const res = await this.usage.consumeIfWithinLimit(userId, metric, limit, amount);
    return { allowed: res.allowed, used: res.used, limit };
  }

  async countActiveSubscriptions(): Promise<number> {
    return this.subs.countActive();
  }

  async expireElapsedSubscriptions(): Promise<number> {
    return this.subs.expireElapsed();
  }
}

function validatePlanNumbers(p: {
  priceStars: number;
  durationDays: number;
  maxChannels: number;
  maxSourcesPerChannel: number;
  dailyAiRequests: number;
  dailyPosts: number;
}): void {
  const fields: Array<[string, number]> = [
    ['priceStars', p.priceStars],
    ['durationDays', p.durationDays],
    ['maxChannels', p.maxChannels],
    ['maxSourcesPerChannel', p.maxSourcesPerChannel],
    ['dailyAiRequests', p.dailyAiRequests],
    ['dailyPosts', p.dailyPosts],
  ];
  for (const [name, val] of fields) {
    if (!Number.isSafeInteger(val) || val < 0) {
      throw new DomainError('VALIDATION', `${name} must be a non-negative integer.`);
    }
  }
}
