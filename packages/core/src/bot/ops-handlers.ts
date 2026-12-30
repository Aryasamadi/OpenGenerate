import type { Message } from '@grammyjs/types';
import type { Translator } from '../i18n/index.js';
import type { BroadcastService } from '../services/broadcasts.js';
import type { OpsService } from '../services/ops.js';
import type { User } from '../storage/repositories.js';
import type { DialogState, DialogStore } from './dialog.js';
import type { ScreenView } from './panel.js';
import {
  decodeAudienceCode,
  formatAudienceLabel,
  renderAdminBroadcastAudiencePicker,
  renderAdminBroadcastDetail,
  renderAdminBroadcastsList,
  renderAdminDeadJobs,
  renderAdminPlatformReport,
  renderAdminSystemHealth,
} from './screens/ops-screens.js';
import { renderPrompt } from './screens/user-screens.js';

export interface OpsHandlerDeps {
  dialogs: DialogStore;
  broadcasts: BroadcastService;
  ops: OpsService;
}

export class OpsBotHandlers {
  constructor(private readonly deps: OpsHandlerDeps) {}

  async handleAdminCallback(
    admin: User,
    parts: string[],
    tr: Translator,
  ): Promise<{ view: ScreenView; toast?: string; alert?: boolean } | null> {
    const action = parts[1];
    switch (action) {
      // --- Platform Broadcasts ---
      case 'bcl': {
        const page = parsePosInt(parts[2], 1);
        const list = await this.deps.broadcasts.listBroadcasts(admin.id, page);
        return { view: renderAdminBroadcastsList(list, tr) };
      }
      case 'bcn':
        return { view: renderAdminBroadcastAudiencePicker(tr) };

      case 'bca': {
        const audience = decodeAudienceCode(parts[2]);
        const count = await this.deps.broadcasts.estimateAudience(admin.id, audience);
        await this.deps.dialogs.set(admin.id, { kind: 'admin_broadcast_body', audience });
        return {
          view: renderPrompt(
            tr('ops_bcast_body_prompt', {
              audience: formatAudienceLabel(audience, tr),
              count,
            }),
            tr,
            'adm:bcl:1',
          ),
        };
      }
      case 'bcv': {
        const id = parsePosInt(parts[2], 0);
        const b = await this.deps.broadcasts.getBroadcast(admin.id, id);
        return { view: renderAdminBroadcastDetail(b, tr) };
      }
      case 'bcs': {
        const id = parsePosInt(parts[2], 0);
        const launched = await this.deps.broadcasts.launchBroadcast(admin.id, id);
        return {
          view: renderAdminBroadcastDetail(launched, tr),
          toast: tr('ops_bcast_launched_toast'),
        };
      }
      case 'bcc': {
        const id = parsePosInt(parts[2], 0);
        const cancelled = await this.deps.broadcasts.cancelBroadcast(admin.id, id);
        return {
          view: renderAdminBroadcastDetail(cancelled, tr),
          toast: tr('ops_bcast_cancelled_toast'),
        };
      }

      // --- System Health & DLQ Recovery ---
      case 'hlt': {
        const health = await this.deps.ops.getSystemHealth(admin.id);
        return { view: renderAdminSystemHealth(health, tr) };
      }
      case 'mnt': {
        await this.deps.ops.triggerMaintenanceNow(admin.id);
        const health = await this.deps.ops.getSystemHealth(admin.id);
        return {
          view: renderAdminSystemHealth(health, tr),
          toast: tr('ops_maint_triggered_toast'),
        };
      }
      case 'dlq': {
        const page = parsePosInt(parts[2], 1);
        const list = await this.deps.ops.listDeadJobs(admin.id, page);
        return { view: renderAdminDeadJobs(list, tr) };
      }
      case 'dlr': {
        const jobId = parsePosInt(parts[2], 0);
        const page = parsePosInt(parts[3], 1);
        await this.deps.ops.retryDeadJob(admin.id, jobId);
        const list = await this.deps.ops.listDeadJobs(admin.id, page);
        return {
          view: renderAdminDeadJobs(list, tr),
          toast: tr('ops_dlq_retried_one', { id: jobId }),
        };
      }
      case 'dlra': {
        const count = await this.deps.ops.retryAllDeadJobs(admin.id);
        const list = await this.deps.ops.listDeadJobs(admin.id, 1);
        return {
          view: renderAdminDeadJobs(list, tr),
          toast: tr('ops_dlq_retried_all', { count }),
        };
      }
      case 'dlp': {
        const count = await this.deps.ops.purgeDeadJobs(admin.id);
        const list = await this.deps.ops.listDeadJobs(admin.id, 1);
        return {
          view: renderAdminDeadJobs(list, tr),
          toast: tr('ops_dlq_purged', { count }),
        };
      }

      // --- Comprehensive Platform Report ---
      case 'rep': {
        const report = await this.deps.ops.getPlatformReport(admin.id);
        return { view: renderAdminPlatformReport(report, tr) };
      }

      default:
        return null;
    }
  }

  async handleDialogInput(
    admin: User,
    message: Message,
    dialog: DialogState,
    tr: Translator,
  ): Promise<ScreenView | null> {
    if (dialog.kind !== 'admin_broadcast_body') return null;
    const text = (message.text ?? '').trim();
    const draft = await this.deps.broadcasts.createDraft(admin.id, dialog.audience, text);
    await this.deps.dialogs.clear(admin.id);
    return renderAdminBroadcastDetail(draft, tr);
  }
}

function parsePosInt(raw: string | undefined, fallback: number): number {
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : fallback;
}
