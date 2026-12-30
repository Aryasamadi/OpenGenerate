import type { JobDetail, JobQueue, JobQueueHealth } from '../jobs/queue.js';
import type { Clock, SqlDriver } from '../ports.js';
import type { AiUsageRepository, AiUsageSummary } from '../storage/phase5-repositories.js';
import type { BroadcastRepository, BroadcastStatus } from '../storage/phase8-repositories.js';
import type { AuditRepository, PageResult } from '../storage/repositories.js';
import { DomainError } from './errors.js';
import type { PlatformSettingsService } from './platform-settings.js';
import type { UserManagementService } from './user-management.js';

export type HealthVerdict = 'healthy' | 'degraded' | 'critical';

export interface FailingSourceSummary {
  id: number;
  channelId: number;
  name: string;
  consecutiveErrors: number;
  lastError: string | null;
}

export interface SystemHealthReport {
  verdict: HealthVerdict;
  alerts: string[];
  globalAutomation: boolean;
  jobs: JobQueueHealth;
  channels: {
    active: number;
    paused: number;
    permissionsError: number;
    archived: number;
  };
  sources: {
    total: number;
    active: number;
    failing: number;
    topFailing: FailingSourceSummary[];
  };
  posts: {
    pendingReview: number;
    scheduled: number;
    published24h: number;
    failed: number;
    uncertain: number;
  };
  qa24h: {
    answered: number;
    failed: number;
    quotaExceeded: number;
    avgLatencyMs: number;
  };
  ai: {
    totalPublic: number;
    activePublic: number;
    circuitOpen: number;
    degraded: number;
    usage24h: AiUsageSummary;
  };
  broadcasts: Record<BroadcastStatus, number>;
}

export interface PlatformStatsReport {
  generatedAt: number;
  users: {
    total: number;
    new24h: number;
    new7d: number;
    active24h: number;
    active7d: number;
    channelAdmins: number;
    superAdmins: number;
    banned: number;
    localeFa: number;
    localeEn: number;
    localeUnset: number;
  };
  monetization: {
    activeSubscriptions: number;
    paidOrders24h: number;
    paidOrders7d: number;
    starsRevenue7d: number;
    starsRevenue30d: number;
    pendingReceipts: number;
    walletCreditsCirculating: number;
  };
  automation: {
    channelsTotal: number;
    channelsActive: number;
    sourcesActive: number;
    itemsDiscovered24h: number;
    itemsDiscovered7d: number;
    postsPublished24h: number;
    postsPublished7d: number;
    postsPublishedAllTime: number;
    postsPendingReview: number;
    qaAnswered24h: number;
    qaAnswered7d: number;
  };
  ai: {
    usage24h: AiUsageSummary;
    usage7d: AiUsageSummary;
  };
  ops: {
    openTickets: number;
    mandatoryChannelsActive: number;
    customUiTexts: number;
    broadcastsCompleted: number;
  };
}

export class OpsService {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
    private readonly jobs: JobQueue,
    private readonly aiUsage: AiUsageRepository,
    private readonly broadcasts: BroadcastRepository,
    private readonly audit: AuditRepository,
    private readonly platformSettings: PlatformSettingsService,
    private readonly userMgmt: UserManagementService,
  ) {}

  /**
   * Real-time operational health report aggregating queues, channels, sources, posts, Q&A, AI, and broadcasts.
   */
  async getSystemHealth(actorId: number): Promise<SystemHealthReport> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const now = this.clock.now();
    const cutoff24h = now - 86_400;

    const [
      globalAutomation,
      jobHealth,
      channelRows,
      sourceAgg,
      topFailingRows,
      postRows,
      postPub24hRow,
      qa24hRows,
      aiProvRows,
      aiUsage24h,
      broadcastCounts,
    ] = await Promise.all([
      this.platformSettings.isGlobalAutomationEnabled(),
      this.jobs.detailedHealth(),
      this.db.all<{ status: string; n: number }>(
        'SELECT status, COUNT(*) AS n FROM channels GROUP BY status',
      ),
      this.db.get<{ total: number; active: number; failing: number }>(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active,
                SUM(CASE WHEN is_active = 1 AND consecutive_errors > 0 THEN 1 ELSE 0 END) AS failing
           FROM sources`,
      ),
      this.db.all<{
        id: number;
        channel_id: number;
        name: string;
        consecutive_errors: number;
        last_error: string | null;
      }>(
        `SELECT id, channel_id, name, consecutive_errors, last_error
           FROM sources
          WHERE is_active = 1 AND consecutive_errors > 0
          ORDER BY consecutive_errors DESC, updated_at DESC
          LIMIT 5`,
      ),
      this.db.all<{ status: string; n: number }>(
        'SELECT status, COUNT(*) AS n FROM posts GROUP BY status',
      ),
      this.db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM posts WHERE status = 'published' AND published_at >= ?",
        [cutoff24h],
      ),
      this.db.all<{ status: string; n: number; sum_lat: number | null }>(
        `SELECT status, COUNT(*) AS n, SUM(latency_ms) AS sum_lat
           FROM qa_interactions
          WHERE created_at >= ?
          GROUP BY status`,
        [cutoff24h],
      ),
      this.db.all<{
        is_active: number;
        consecutive_failures: number;
        circuit_open_until: number | null;
      }>(
        "SELECT is_active, consecutive_failures, circuit_open_until FROM ai_providers WHERE scope = 'public'",
      ),
      this.aiUsage.summarize({ sinceSeconds: 86_400 }),
      this.broadcasts.countByStatus(),
    ]);

    const channels = { active: 0, paused: 0, permissionsError: 0, archived: 0 };
    for (const r of channelRows) {
      const n = Number(r.n);
      if (r.status === 'active') channels.active = n;
      else if (r.status === 'paused') channels.paused = n;
      else if (r.status === 'permissions_error') channels.permissionsError = n;
      else if (r.status === 'archived') channels.archived = n;
    }

    const posts = {
      pendingReview: 0,
      scheduled: 0,
      published24h: Number(postPub24hRow?.n ?? 0),
      failed: 0,
      uncertain: 0,
    };
    for (const r of postRows) {
      const n = Number(r.n);
      if (r.status === 'pending_review') posts.pendingReview = n;
      else if (r.status === 'scheduled' || r.status === 'approved') posts.scheduled += n;
      else if (r.status === 'failed') posts.failed = n;
      else if (r.status === 'uncertain') posts.uncertain = n;
    }

    let qaAnswered = 0;
    let qaFailed = 0;
    let qaQuota = 0;
    let qaLatSum = 0;
    for (const r of qa24hRows) {
      const n = Number(r.n);
      if (r.status === 'answered') {
        qaAnswered = n;
        qaLatSum = Number(r.sum_lat ?? 0);
      } else if (r.status === 'failed') {
        qaFailed = n;
      } else if (r.status === 'quota_exceeded') {
        qaQuota = n;
      }
    }

    let activePublic = 0;
    let circuitOpen = 0;
    let degraded = 0;
    for (const p of aiProvRows) {
      if (Number(p.is_active) === 0) continue;
      activePublic++;
      if (p.circuit_open_until !== null && Number(p.circuit_open_until) > now) {
        circuitOpen++;
      } else if (Number(p.consecutive_failures) > 0) {
        degraded++;
      }
    }

    const sources = {
      total: Number(sourceAgg?.total ?? 0),
      active: Number(sourceAgg?.active ?? 0),
      failing: Number(sourceAgg?.failing ?? 0),
      topFailing: topFailingRows.map((s) => ({
        id: Number(s.id),
        channelId: Number(s.channel_id),
        name: s.name,
        consecutiveErrors: Number(s.consecutive_errors),
        lastError: s.last_error,
      })),
    };

    // Derive transparent verdict and concrete actionable alerts
    const alerts: string[] = [];
    let verdict: HealthVerdict = 'healthy';
    const escalate = (level: HealthVerdict, msg: string) => {
      alerts.push(msg);
      if (level === 'critical' || (level === 'degraded' && verdict === 'healthy')) {
        verdict = level;
      }
    };

    if (jobHealth.overdueQueued > 0) {
      escalate('critical', `${jobHealth.overdueQueued} queued job(s) overdue >5m (check worker).`);
    }
    if (jobHealth.expiredLeases > 0) {
      escalate('critical', `${jobHealth.expiredLeases} running job(s) have expired leases.`);
    }
    if (activePublic > 0 && circuitOpen >= activePublic) {
      escalate('critical', 'All active public AI providers currently have open circuit breakers.');
    } else if (circuitOpen > 0) {
      escalate(
        'degraded',
        `${circuitOpen} public AI provider(s) temporarily excluded (circuit open).`,
      );
    }
    if (!globalAutomation) {
      escalate('degraded', 'Global automation is paused.');
    }
    if (jobHealth.counts.dead > 0) {
      escalate('degraded', `${jobHealth.counts.dead} dead-letter job(s) require inspection.`);
    }
    if (channels.permissionsError > 0) {
      escalate('degraded', `${channels.permissionsError} channel(s) have bot permission errors.`);
    }
    if (sources.failing > 0) {
      escalate(
        'degraded',
        `${sources.failing} active content source(s) experiencing fetch errors.`,
      );
    }
    if (posts.uncertain > 0) {
      escalate('degraded', `${posts.uncertain} post(s) in uncertain delivery state.`);
    }
    if (posts.failed > 0) {
      escalate('degraded', `${posts.failed} failed post(s).`);
    }
    if (degraded > 0) {
      escalate('degraded', `${degraded} public AI provider(s) reporting recent errors.`);
    }

    return {
      verdict,
      alerts,
      globalAutomation,
      jobs: jobHealth,
      channels,
      sources,
      posts,
      qa24h: {
        answered: qaAnswered,
        failed: qaFailed,
        quotaExceeded: qaQuota,
        avgLatencyMs: qaAnswered > 0 ? Math.round(qaLatSum / qaAnswered) : 0,
      },
      ai: {
        totalPublic: aiProvRows.length,
        activePublic,
        circuitOpen,
        degraded,
        usage24h: aiUsage24h,
      },
      broadcasts: broadcastCounts,
    };
  }

  /**
   * Comprehensive multi-domain platform statistics & operational executive report.
   */
  async getPlatformReport(actorId: number): Promise<PlatformStatsReport> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const now = this.clock.now();
    const cut24h = now - 86_400;
    const cut7d = now - 7 * 86_400;
    const cut30d = now - 30 * 86_400;

    const [
      userAgg,
      subRow,
      orderAgg,
      receiptRow,
      walletRow,
      channelAgg,
      sourceRow,
      itemAgg,
      postAgg,
      qaAgg,
      ai24h,
      ai7d,
      ticketRow,
      mshipRow,
      uiTextRow,
      bcastRow,
    ] = await Promise.all([
      this.db.get<{
        total: number;
        new24h: number;
        new7d: number;
        active24h: number;
        active7d: number;
        channel_admins: number;
        super_admins: number;
        banned: number;
        loc_fa: number;
        loc_en: number;
        loc_unset: number;
      }>(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS new24h,
                SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS new7d,
                SUM(CASE WHEN last_seen_at >= ? THEN 1 ELSE 0 END) AS active24h,
                SUM(CASE WHEN last_seen_at >= ? THEN 1 ELSE 0 END) AS active7d,
                SUM(CASE WHEN role = 'channel_admin' THEN 1 ELSE 0 END) AS channel_admins,
                SUM(CASE WHEN role = 'super_admin' THEN 1 ELSE 0 END) AS super_admins,
                SUM(CASE WHEN is_banned = 1 THEN 1 ELSE 0 END) AS banned,
                SUM(CASE WHEN locale = 'fa' THEN 1 ELSE 0 END) AS loc_fa,
                SUM(CASE WHEN locale = 'en' THEN 1 ELSE 0 END) AS loc_en,
                SUM(CASE WHEN locale IS NULL THEN 1 ELSE 0 END) AS loc_unset
           FROM users`,
        [cut24h, cut7d, cut24h, cut7d],
      ),
      this.db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM subscriptions WHERE status = 'active' AND (expires_at IS NULL OR expires_at > ?)",
        [now],
      ),
      this.db.get<{
        orders24h: number;
        orders7d: number;
        rev7d: number;
        rev30d: number;
      }>(
        `SELECT SUM(CASE WHEN paid_at >= ? THEN 1 ELSE 0 END) AS orders24h,
                SUM(CASE WHEN paid_at >= ? THEN 1 ELSE 0 END) AS orders7d,
                SUM(CASE WHEN paid_at >= ? AND currency = 'XTR' THEN final_amount ELSE 0 END) AS rev7d,
                SUM(CASE WHEN paid_at >= ? AND currency = 'XTR' THEN final_amount ELSE 0 END) AS rev30d
           FROM payment_orders
          WHERE status = 'paid'`,
        [cut24h, cut7d, cut7d, cut30d],
      ),
      this.db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM payment_receipts WHERE status = 'pending'",
      ),
      this.db.get<{ bal: number }>('SELECT COALESCE(SUM(delta), 0) AS bal FROM wallet_ledger'),
      this.db.get<{ total: number; active: number }>(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active
           FROM channels
          WHERE status <> 'archived'`,
      ),
      this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sources WHERE is_active = 1'),
      this.db.get<{ d24h: number; d7d: number }>(
        `SELECT SUM(CASE WHEN discovered_at >= ? THEN 1 ELSE 0 END) AS d24h,
                SUM(CASE WHEN discovered_at >= ? THEN 1 ELSE 0 END) AS d7d
           FROM content_items`,
        [cut24h, cut7d],
      ),
      this.db.get<{ p24h: number; p7d: number; p_all: number; pending: number }>(
        `SELECT SUM(CASE WHEN status = 'published' AND published_at >= ? THEN 1 ELSE 0 END) AS p24h,
                SUM(CASE WHEN status = 'published' AND published_at >= ? THEN 1 ELSE 0 END) AS p7d,
                SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END) AS p_all,
                SUM(CASE WHEN status = 'pending_review' THEN 1 ELSE 0 END) AS pending
           FROM posts`,
        [cut24h, cut7d],
      ),
      this.db.get<{ q24h: number; q7d: number }>(
        `SELECT SUM(CASE WHEN status = 'answered' AND created_at >= ? THEN 1 ELSE 0 END) AS q24h,
                SUM(CASE WHEN status = 'answered' AND created_at >= ? THEN 1 ELSE 0 END) AS q7d
           FROM qa_interactions`,
        [cut24h, cut7d],
      ),
      this.aiUsage.summarize({ sinceSeconds: 86_400 }),
      this.aiUsage.summarize({ sinceSeconds: 7 * 86_400 }),
      this.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM support_tickets WHERE status = 'open'"),
      this.db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM mandatory_channels WHERE is_active = 1',
      ),
      this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM ui_text_overrides'),
      this.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM broadcasts WHERE status = 'completed'"),
    ]);

    return {
      generatedAt: now,
      users: {
        total: Number(userAgg?.total ?? 0),
        new24h: Number(userAgg?.new24h ?? 0),
        new7d: Number(userAgg?.new7d ?? 0),
        active24h: Number(userAgg?.active24h ?? 0),
        active7d: Number(userAgg?.active7d ?? 0),
        channelAdmins: Number(userAgg?.channel_admins ?? 0),
        superAdmins: Number(userAgg?.super_admins ?? 0),
        banned: Number(userAgg?.banned ?? 0),
        localeFa: Number(userAgg?.loc_fa ?? 0),
        localeEn: Number(userAgg?.loc_en ?? 0),
        localeUnset: Number(userAgg?.loc_unset ?? 0),
      },
      monetization: {
        activeSubscriptions: Number(subRow?.n ?? 0),
        paidOrders24h: Number(orderAgg?.orders24h ?? 0),
        paidOrders7d: Number(orderAgg?.orders7d ?? 0),
        starsRevenue7d: Number(orderAgg?.rev7d ?? 0),
        starsRevenue30d: Number(orderAgg?.rev30d ?? 0),
        pendingReceipts: Number(receiptRow?.n ?? 0),
        walletCreditsCirculating: Number(walletRow?.bal ?? 0),
      },
      automation: {
        channelsTotal: Number(channelAgg?.total ?? 0),
        channelsActive: Number(channelAgg?.active ?? 0),
        sourcesActive: Number(sourceRow?.n ?? 0),
        itemsDiscovered24h: Number(itemAgg?.d24h ?? 0),
        itemsDiscovered7d: Number(itemAgg?.d7d ?? 0),
        postsPublished24h: Number(postAgg?.p24h ?? 0),
        postsPublished7d: Number(postAgg?.p7d ?? 0),
        postsPublishedAllTime: Number(postAgg?.p_all ?? 0),
        postsPendingReview: Number(postAgg?.pending ?? 0),
        qaAnswered24h: Number(qaAgg?.q24h ?? 0),
        qaAnswered7d: Number(qaAgg?.q7d ?? 0),
      },
      ai: {
        usage24h: ai24h,
        usage7d: ai7d,
      },
      ops: {
        openTickets: Number(ticketRow?.n ?? 0),
        mandatoryChannelsActive: Number(mshipRow?.n ?? 0),
        customUiTexts: Number(uiTextRow?.n ?? 0),
        broadcastsCompleted: Number(bcastRow?.n ?? 0),
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Dead-Letter Queue Recovery & Manual Maintenance Controls (Audited)
  // ---------------------------------------------------------------------------

  async listDeadJobs(actorId: number, page = 1, pageSize = 6): Promise<PageResult<JobDetail>> {
    await this.userMgmt.assertSuperAdmin(actorId);
    return this.jobs.listByStatus('dead', page, pageSize);
  }

  async retryDeadJob(actorId: number, jobId: number): Promise<void> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const ok = await this.jobs.retryDeadJob(jobId);
    if (!ok) {
      throw new DomainError('NOT_FOUND', `Dead job #${jobId} not found.`);
    }
    await this.audit.record({
      actorId,
      action: 'ops.job_retried',
      targetType: 'job',
      targetId: String(jobId),
    });
  }

  async retryAllDeadJobs(actorId: number): Promise<number> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const count = await this.jobs.retryAllDead(100);
    await this.audit.record({
      actorId,
      action: 'ops.jobs_retried_all',
      targetType: 'job',
      targetId: null,
      details: { count },
    });
    return count;
  }

  async purgeDeadJobs(actorId: number): Promise<number> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const count = await this.jobs.purgeDead(500);
    await this.audit.record({
      actorId,
      action: 'ops.jobs_purged',
      targetType: 'job',
      targetId: null,
      details: { count },
    });
    return count;
  }

  async triggerMaintenanceNow(actorId: number): Promise<number | null> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const jobId = await this.jobs.enqueue(
      'system.maintenance',
      { triggeredBy: actorId },
      { priority: 50, idempotencyKey: `maint:manual:${this.clock.now()}` },
    );
    await this.audit.record({
      actorId,
      action: 'ops.maintenance_triggered',
      targetType: 'job',
      targetId: jobId === null ? null : String(jobId),
    });
    return jobId;
  }
}
