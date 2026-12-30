import type { Message } from '@grammyjs/types';
import type { Translator } from '../i18n/index.js';
import { DomainError } from '../services/errors.js';
import type { PipelineService } from '../services/pipeline.js';
import type { User } from '../storage/repositories.js';
import type { DialogState, DialogStore } from './dialog.js';
import type { ScreenView } from './panel.js';
import {
  decodePostFilter,
  renderChannelPostsList,
  renderEndToEndTestResult,
  renderPostDetail,
} from './screens/pipeline-screens.js';
import { renderPrompt } from './screens/user-screens.js';

export interface PipelineHandlerDeps {
  dialogs: DialogStore;
  pipeline: PipelineService;
}

export class PipelineBotHandlers {
  constructor(private readonly deps: PipelineHandlerDeps) {}

  async handleCallback(
    user: User,
    parts: string[],
    tr: Translator,
  ): Promise<{ view: ScreenView; toast?: string; alert?: boolean }> {
    const action = parts[1];
    switch (action) {
      case 'l': {
        const channelId = parsePosInt(parts[2], 0);
        const filter = decodePostFilter(parts[3]);
        const page = parsePosInt(parts[4], 1);
        const res = await this.deps.pipeline.listChannelPosts(user.id, channelId, filter, page);
        return { view: renderChannelPostsList(res.channel, filter, res.page, res.counts, tr) };
      }

      case 'proc': {
        const channelId = parsePosInt(parts[2], 0);
        const summary = await this.deps.pipeline.processChannelPending(user.id, channelId, 5);
        const res = await this.deps.pipeline.listChannelPosts(user.id, channelId, 'pending', 1);
        return {
          view: renderChannelPostsList(res.channel, 'pending', res.page, res.counts, tr),
          toast: tr('pip_process_done_toast', {
            processed: summary.processed,
            pending: summary.pendingReview,
            scheduled: summary.scheduled,
            rejected: summary.rejected,
          }),
        };
      }

      case 'e2e': {
        const channelId = parsePosInt(parts[2], 0);
        const res = await this.deps.pipeline.runEndToEndTest(user.id, channelId);
        return { view: renderEndToEndTestResult(res, tr) };
      }

      case 'v': {
        const postId = parsePosInt(parts[2], 0);
        const { post, channel } = await this.deps.pipeline.getPostForActor(user.id, postId);
        return { view: renderPostDetail(post, channel, tr) };
      }

      case 'ap': {
        const postId = parsePosInt(parts[2], 0);
        await this.deps.pipeline.approvePost(user.id, postId, { publishNow: false });
        const { post, channel } = await this.deps.pipeline.getPostForActor(user.id, postId);
        return {
          view: renderPostDetail(post, channel, tr),
          toast: tr('pip_approved_sched'),
        };
      }

      case 'pn': {
        const postId = parsePosInt(parts[2], 0);
        const outcome = await this.deps.pipeline.approvePost(user.id, postId, { publishNow: true });
        const { post, channel } = await this.deps.pipeline.getPostForActor(user.id, postId);
        const { toast, alert } = formatPublishOutcomeToast(outcome, tr);
        return { view: renderPostDetail(post, channel, tr), toast, alert };
      }

      case 'rt': {
        const postId = parsePosInt(parts[2], 0);
        const outcome = await this.deps.pipeline.retryPost(user.id, postId);
        const { post, channel } = await this.deps.pipeline.getPostForActor(user.id, postId);
        const { toast, alert } = formatPublishOutcomeToast(outcome, tr);
        return { view: renderPostDetail(post, channel, tr), toast, alert };
      }

      case 'ed': {
        const postId = parsePosInt(parts[2], 0);
        await this.deps.pipeline.getPostForActor(user.id, postId);
        await this.deps.dialogs.set(user.id, { kind: 'post_edit_body', postId });
        return { view: renderPrompt(tr('pip_edit_prompt', { id: postId }), tr, `pip:v:${postId}`) };
      }

      case 'rj': {
        const postId = parsePosInt(parts[2], 0);
        const updated = await this.deps.pipeline.rejectPost(user.id, postId);
        const { channel } = await this.deps.pipeline.getPostForActor(user.id, postId);
        return { view: renderPostDetail(updated, channel, tr), toast: tr('pip_rejected_ok') };
      }

      case 'dl': {
        const postId = parsePosInt(parts[2], 0);
        const updated = await this.deps.pipeline.deletePost(user.id, postId);
        const { channel } = await this.deps.pipeline.getPostForActor(user.id, postId);
        return { view: renderPostDetail(updated, channel, tr), toast: tr('pip_deleted_ok') };
      }

      case 'rc': {
        const postId = parsePosInt(parts[2], 0);
        const updated = await this.deps.pipeline.recoverPost(user.id, postId);
        const { channel } = await this.deps.pipeline.getPostForActor(user.id, postId);
        return { view: renderPostDetail(updated, channel, tr), toast: tr('pip_recovered_ok') };
      }

      default:
        throw new DomainError('NOT_FOUND', 'Unknown pipeline action.');
    }
  }

  async handleDialogInput(
    user: User,
    message: Message,
    dialog: DialogState,
    tr: Translator,
  ): Promise<ScreenView | null> {
    if (dialog.kind !== 'post_edit_body') return null;
    const text = (message.text ?? '').trim();
    const updated = await this.deps.pipeline.editPostBody(user.id, dialog.postId, text);
    const { channel } = await this.deps.pipeline.getPostForActor(user.id, dialog.postId);
    await this.deps.dialogs.clear(user.id);
    return renderPostDetail(updated, channel, tr, tr('pip_edited_ok'));
  }
}

function formatPublishOutcomeToast(
  outcome: { status: string; telegramMessageId?: number; error?: string },
  tr: Translator,
): { toast: string; alert: boolean } {
  switch (outcome.status) {
    case 'published':
      return {
        toast: tr('pip_published_ok', { msgId: outcome.telegramMessageId ?? 0 }),
        alert: false,
      };
    case 'rescheduled':
      return { toast: tr('pip_rescheduled_toast'), alert: false };
    case 'uncertain':
      return { toast: tr('pip_uncertain_toast'), alert: true };
    case 'failed':
      return {
        toast: tr('pip_publish_fail_toast', { error: outcome.error ?? 'error' }).slice(0, 190),
        alert: true,
      };
    default:
      return { toast: tr('pip_approved_sched'), alert: false };
  }
}

function parsePosInt(raw: string | undefined, fallback: number): number {
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : fallback;
}
