import type { Message } from '@grammyjs/types';
import type { Translator } from '../i18n/index.js';
import type { KvStore } from '../ports.js';
import { DomainError } from '../services/errors.js';
import type {
  ChannelDiagnosticResult,
  DiagnosticProgressEvent,
  DiagnosticStageKey,
  DiagnosticStageResult,
  PipelineService,
} from '../services/pipeline.js';
import type { User } from '../storage/repositories.js';
import type { BotApi } from '../telegram/api.js';
import type { DialogState, DialogStore } from './dialog.js';
import type { ScreenView } from './panel.js';
import {
  decodePostFilter,
  renderChannelDiagnostic,
  renderChannelDiagnosticQuickReport,
  renderChannelPostsList,
  renderDiagnosticProgress,
  renderPostDetail,
} from './screens/pipeline-screens.js';
import { renderPrompt } from './screens/user-screens.js';

export interface PipelineHandlerDeps {
  dialogs: DialogStore;
  pipeline: PipelineService;
  api?: BotApi;
  kv?: KvStore;
}

const DIAG_CACHE_TTL = 600;

export class PipelineBotHandlers {
  constructor(private readonly deps: PipelineHandlerDeps) {}

  private diagCacheKey(userId: number, channelId: number): string {
    return `diag_last:${userId}:${channelId}`;
  }

  private async sendTyping(chatId: number): Promise<void> {
    if (!this.deps.api) return;
    try {
      await this.deps.api.call('sendChatAction', { chat_id: chatId, action: 'typing' });
    } catch {
      // ignore in mocked/test environments
    }
  }

  async handleCallback(
    user: User,
    parts: string[],
    tr: Translator,
    chatId: number = user.id,
  ): Promise<{ view: ScreenView | null; toast?: string; alert?: boolean }> {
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
        await this.sendTyping(chatId);
        const summary = await this.deps.pipeline.processChannelPending(user.id, channelId, 5);
        const res = await this.deps.pipeline.listChannelPosts(user.id, channelId, 'pending', 1);
        const errBase = tr('pip_process_done_with_err', {
          processed: summary.processed,
          pending: summary.pendingReview,
          scheduled: summary.scheduled,
          rejected: summary.rejected,
          errors: summary.errors,
        });
        const errToast = summary.lastError
          ? `${errBase}\n${summary.lastError.slice(0, 110)}`.slice(0, 195)
          : errBase;
        return {
          view: renderChannelPostsList(res.channel, 'pending', res.page, res.counts, tr),
          toast:
            summary.errors > 0
              ? errToast
              : tr('pip_process_done_toast', {
                  processed: summary.processed,
                  pending: summary.pendingReview,
                  scheduled: summary.scheduled,
                  rejected: summary.rejected,
                }),
          alert: summary.errors > 0,
        };
      }

      case 'e2e': {
        const channelId = parsePosInt(parts[2], 0);
        const channelInfo = await this.deps.pipeline.listChannelPosts(
          user.id,
          channelId,
          'pending',
          1,
        );
        const channelTitle = channelInfo.channel.title;

        await this.sendTyping(chatId);
        const completed = new Map<DiagnosticStageKey, DiagnosticStageResult['status']>();
        let statusMessageId: number | null = null;
        let lastProgressText = '';

        if (this.deps.api) {
          try {
            const initialText = renderDiagnosticProgress(
              channelTitle,
              5,
              'channel_permissions',
              completed,
              tr,
            );
            const sent = await this.deps.api.call('sendMessage', {
              chat_id: chatId,
              text: initialText,
              parse_mode: 'HTML',
              link_preview_options: { is_disabled: true },
            });
            statusMessageId = sent.message_id;
            lastProgressText = initialText;
          } catch {
            statusMessageId = null;
          }
        }

        const onProgress = async (ev: DiagnosticProgressEvent) => {
          if (ev.phase === 'done' && ev.status) {
            completed.set(ev.stage, ev.status);
          }
          if (
            ev.phase === 'running' &&
            (ev.stage === 'ai_generation' || ev.stage === 'telegram_publish')
          ) {
            await this.sendTyping(chatId);
          }
          if (!this.deps.api || statusMessageId === null) return;
          const nextText = renderDiagnosticProgress(
            channelTitle,
            ev.percent,
            ev.phase === 'running' ? ev.stage : null,
            completed,
            tr,
          );
          if (nextText === lastProgressText) return;
          lastProgressText = nextText;
          try {
            await this.deps.api.call('editMessageText', {
              chat_id: chatId,
              message_id: statusMessageId,
              text: nextText,
              parse_mode: 'HTML',
              link_preview_options: { is_disabled: true },
            });
          } catch {
            // Ignore transient editMessageText conflicts
          }
        };

        let res: ChannelDiagnosticResult;
        try {
          res = await this.deps.pipeline.runChannelDiagnostic(user.id, channelId, {
            sendTestPost: true,
            onProgress,
          });
        } catch (err) {
          const errText = err instanceof Error ? err.message : String(err);
          const safeErr = errText.replace(/<[^>]+>/g, '').slice(0, 260);
          if (this.deps.api && statusMessageId !== null) {
            await this.deps.api
              .call('editMessageText', {
                chat_id: chatId,
                message_id: statusMessageId,
                text: `${tr('diag_title', { title: channelTitle })}\n\n❌ <b>${tr('diag_quick_fail_hdr')}</b>\n<code>${safeErr}</code>`,
                parse_mode: 'HTML',
                link_preview_options: { is_disabled: true },
              })
              .catch(() => undefined);
          }
          throw err;
        }
        await this.deps.kv?.set(this.diagCacheKey(user.id, channelId), res, DIAG_CACHE_TTL);

        const reportView = renderChannelDiagnosticQuickReport(res, tr, { showTech: false });
        const failedStage = res.stages.find((s) => s.status === 'fail');
        const failToast = failedStage?.detail
          ? `❌ ${failedStage.detail.replace(/<[^>]+>/g, '').slice(0, 185)}`
          : tr('diag_toast_fail');
        const toast = res.ok
          ? res.testMessageId !== null
            ? tr('diag_toast_published')
            : tr('diag_toast_ok')
          : failToast;

        if (this.deps.api && statusMessageId !== null) {
          try {
            await this.deps.api.call('editMessageText', {
              chat_id: chatId,
              message_id: statusMessageId,
              text: reportView.text,
              parse_mode: 'HTML',
              reply_markup: reportView.keyboard
                ? { inline_keyboard: reportView.keyboard }
                : undefined,
              link_preview_options: { is_disabled: true },
            });
            // Keep the channel panel above completely intact!
            return { view: null, toast, alert: !res.ok };
          } catch {
            // Fall through to normal panel render if editing status message fails
          }
        }

        return { view: reportView, toast, alert: !res.ok };
      }

      case 'e2es': {
        const channelId = parsePosInt(parts[2], 0);
        await this.sendTyping(chatId);
        const res = await this.deps.pipeline.runChannelDiagnostic(user.id, channelId, {
          sendTestPost: true,
        });
        await this.deps.kv?.set(this.diagCacheKey(user.id, channelId), res, DIAG_CACHE_TTL);
        const banner =
          res.testMessageId !== null
            ? tr('diag_live_sent_ok', { msgId: res.testMessageId })
            : undefined;
        const failedStage = res.stages.find((s) => s.status === 'fail');
        const failToast = failedStage?.detail
          ? `❌ ${failedStage.detail.replace(/<[^>]+>/g, '').slice(0, 185)}`
          : tr('diag_toast_fail');
        return {
          view: renderChannelDiagnosticQuickReport(res, tr, { showTech: false, banner }),
          toast: res.ok ? tr('diag_toast_published') : failToast,
          alert: !res.ok,
        };
      }

      case 'e2et': {
        const channelId = parsePosInt(parts[2], 0);
        const showTech = parts[3] === '1';
        let cached =
          (await this.deps.kv?.get<ChannelDiagnosticResult>(
            this.diagCacheKey(user.id, channelId),
          )) ?? null;
        if (!cached) {
          cached = await this.deps.pipeline.runChannelDiagnostic(user.id, channelId, {
            sendTestPost: false,
          });
          await this.deps.kv?.set(this.diagCacheKey(user.id, channelId), cached, DIAG_CACHE_TTL);
        }
        return { view: renderChannelDiagnosticQuickReport(cached, tr, { showTech }) };
      }

      case 'e2ed': {
        const channelId = parsePosInt(parts[2], 0);
        const msgId = parsePosInt(parts[3], 0);
        const deleted = await this.deps.pipeline.deleteDiagnosticTestPost(
          user.id,
          channelId,
          msgId,
        );
        const cached =
          (await this.deps.kv?.get<ChannelDiagnosticResult>(
            this.diagCacheKey(user.id, channelId),
          )) ?? null;
        if (cached) {
          const updated: ChannelDiagnosticResult = deleted
            ? { ...cached, testMessageId: null, testPostUrl: null }
            : cached;
          await this.deps.kv?.set(this.diagCacheKey(user.id, channelId), updated, DIAG_CACHE_TTL);
          return {
            view: renderChannelDiagnosticQuickReport(updated, tr, {
              showTech: false,
              banner: deleted ? tr('diag_live_deleted_ok') : tr('diag_live_delete_fail'),
            }),
            toast: deleted ? tr('diag_live_deleted_ok') : tr('diag_live_delete_fail'),
            alert: !deleted,
          };
        }
        const fresh = await this.deps.pipeline.runChannelDiagnostic(user.id, channelId, {
          sendTestPost: false,
        });
        return {
          view: renderChannelDiagnostic(fresh, tr, {
            showTech: false,
            banner: deleted ? tr('diag_live_deleted_ok') : tr('diag_live_delete_fail'),
          }),
          toast: deleted ? tr('diag_live_deleted_ok') : tr('diag_live_delete_fail'),
          alert: !deleted,
        };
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
