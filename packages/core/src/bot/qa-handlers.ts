import type { Message } from '@grammyjs/types';
import type { Translator } from '../i18n/index.js';
import type { ChannelService } from '../services/channels.js';
import type { DiscussionGroupErrorCode, QaService } from '../services/qa.js';
import type { User } from '../storage/repositories.js';
import type { BotApi } from '../telegram/api.js';
import type { DialogState, DialogStore } from './dialog.js';
import { inlineButton, type ScreenView } from './panel.js';
import {
  renderChannelQaHistory,
  renderChannelQaHub,
  renderQaDryRunResult,
} from './screens/qa-screens.js';
import { renderPrompt } from './screens/user-screens.js';

const COOLDOWN_STEPS = [15, 30, 60, 120, 300] as const;
const MAX_WORDS_STEPS = [80, 150, 250, 400] as const;

export interface QaHandlerDeps {
  api?: BotApi;
  dialogs: DialogStore;
  channels: ChannelService;
  qa: QaService;
}

export class QaBotHandlers {
  constructor(private readonly deps: QaHandlerDeps) {}

  private async sendTyping(chatId: number): Promise<void> {
    if (!this.deps.api) return;
    try {
      await this.deps.api.call('sendChatAction', { chat_id: chatId, action: 'typing' });
    } catch {
      // ignore in mocked environments
    }
  }

  async handleCallback(
    user: User,
    parts: string[],
    tr: Translator,
  ): Promise<{ view: ScreenView; toast?: string; alert?: boolean }> {
    const action = parts[1];
    const channelId = parsePosInt(parts[2], 0);

    switch (action) {
      case 'v': {
        const dash = await this.deps.qa.getChannelQaDashboard(user.id, channelId);
        return { view: renderChannelQaHub(dash, tr) };
      }

      case 'tog': {
        const cur = await this.deps.channels.getChannelForActor(user.id, channelId);
        const nextEnabled = !cur.contentConfig.qaEnabled;
        let banner: string | undefined;
        if (nextEnabled) {
          const status = await this.deps.qa.verifyDiscussionGroupAccess(user.id, channelId);
          if (status.errorCode) {
            const errText = formatGroupError(status.errorCode, status.error, tr);
            const dash = await this.deps.qa.getChannelQaDashboard(user.id, channelId);
            return {
              view: renderChannelQaHub(dash, tr, tr('qa_group_warn_banner', { error: errText })),
              toast: errText.slice(0, 190),
              alert: true,
            };
          }
          if (!status.botIsAdmin) {
            banner = tr('qa_group_ok_banner', {
              group: status.groupTitle ?? String(status.linkedChatId ?? ''),
              admin: tr('qa_group_privacy_tip'),
            });
          }
        }
        await this.deps.channels.updateContentConfig(user.id, channelId, {
          qaEnabled: nextEnabled,
        });
        const dash = await this.deps.qa.getChannelQaDashboard(user.id, channelId);
        return {
          view: renderChannelQaHub(dash, tr, banner),
          toast: nextEnabled ? tr('qa_toggled_on') : tr('qa_toggled_off'),
        };
      }

      case 'chk': {
        const status = await this.deps.qa.verifyDiscussionGroupAccess(user.id, channelId);
        const dash = await this.deps.qa.getChannelQaDashboard(user.id, channelId);
        const errText = status.errorCode
          ? formatGroupError(status.errorCode, status.error, tr)
          : status.error;
        const banner = errText
          ? tr('qa_group_warn_banner', { error: errText })
          : tr('qa_group_ok_banner', {
              group: status.groupTitle ?? String(status.linkedChatId ?? ''),
              admin: status.botIsAdmin ? '✅' : tr('qa_group_privacy_tip'),
            });
        return {
          view: renderChannelQaHub(dash, tr, banner),
          toast: errText ? tr('toast_qa_group_err') : tr('toast_qa_group_ok'),
          alert: Boolean(errText),
        };
      }

      case 'md': {
        const cur = await this.deps.channels.getChannelForActor(user.id, channelId);
        const nextMode = cur.contentConfig.qaTriggerMode === 'reply' ? 'mention' : 'reply';
        await this.deps.channels.updateContentConfig(user.id, channelId, {
          qaTriggerMode: nextMode,
        });
        const dash = await this.deps.qa.getChannelQaDashboard(user.id, channelId);
        return {
          view: renderChannelQaHub(dash, tr),
          toast: tr('toast_saved'),
        };
      }

      case 'cd': {
        const cur = await this.deps.channels.getChannelForActor(user.id, channelId);
        const idx = COOLDOWN_STEPS.indexOf(
          cur.contentConfig.qaCooldownSec as (typeof COOLDOWN_STEPS)[number],
        );
        const nextSec = COOLDOWN_STEPS[(idx + 1) % COOLDOWN_STEPS.length]!;
        await this.deps.channels.updateContentConfig(user.id, channelId, {
          qaCooldownSec: nextSec,
        });
        const dash = await this.deps.qa.getChannelQaDashboard(user.id, channelId);
        return {
          view: renderChannelQaHub(dash, tr),
          toast: tr('toast_qa_cooldown', { sec: nextSec }),
        };
      }

      case 'mw': {
        const cur = await this.deps.channels.getChannelForActor(user.id, channelId);
        const idx = MAX_WORDS_STEPS.indexOf(
          cur.contentConfig.qaMaxAnswerWords as (typeof MAX_WORDS_STEPS)[number],
        );
        const nextWords = MAX_WORDS_STEPS[(idx + 1) % MAX_WORDS_STEPS.length]!;
        await this.deps.channels.updateContentConfig(user.id, channelId, {
          qaMaxAnswerWords: nextWords,
        });
        const dash = await this.deps.qa.getChannelQaDashboard(user.id, channelId);
        return {
          view: renderChannelQaHub(dash, tr),
          toast: tr('toast_qa_max_words', { words: nextWords }),
        };
      }

      case 'sc': {
        const cur = await this.deps.channels.getChannelForActor(user.id, channelId);
        await this.deps.channels.updateContentConfig(user.id, channelId, {
          qaOnlyTrackedPosts: !cur.contentConfig.qaOnlyTrackedPosts,
        });
        const dash = await this.deps.qa.getChannelQaDashboard(user.id, channelId);
        return {
          view: renderChannelQaHub(dash, tr),
          toast: tr('toast_saved'),
        };
      }

      case 'pr': {
        const ch = await this.deps.channels.getChannelForActor(user.id, channelId);
        const current = ch.contentConfig.qaSystemPrompt ?? tr('qa_prompt_default_sample');
        await this.deps.dialogs.set(user.id, { kind: 'channel_edit_qa_prompt', channelId });
        return {
          view: renderPrompt(
            tr('qa_prompt_prompt', { title: ch.title, current }),
            tr,
            `qa:v:${channelId}`,
            [inlineButton(tr('btn_reset_default'), `qa:rst:${channelId}`)],
          ),
        };
      }

      case 'rst': {
        await this.deps.channels.updateContentConfig(user.id, channelId, { qaSystemPrompt: null });
        await this.deps.dialogs.clear(user.id);
        const dash = await this.deps.qa.getChannelQaDashboard(user.id, channelId);
        return {
          view: renderChannelQaHub(dash, tr),
          toast: tr('toast_reset_ok'),
        };
      }

      case 'tst': {
        const ch = await this.deps.channels.getChannelForActor(user.id, channelId);
        await this.deps.dialogs.set(user.id, { kind: 'qa_test_question', channelId });
        return {
          view: renderPrompt(tr('qa_test_prompt', { title: ch.title }), tr, `qa:v:${channelId}`),
        };
      }

      case 'h': {
        const page = parsePosInt(parts[3], 1);
        const res = await this.deps.qa.listChannelQaHistory(user.id, channelId, page);
        return { view: renderChannelQaHistory(res.channel, res.page, tr) };
      }

      default: {
        const dash = await this.deps.qa.getChannelQaDashboard(user.id, channelId);
        return { view: renderChannelQaHub(dash, tr) };
      }
    }
  }

  async handleDialogInput(
    user: User,
    message: Message,
    dialog: DialogState,
    tr: Translator,
  ): Promise<ScreenView | null> {
    const text = (message.text ?? '').trim();

    switch (dialog.kind) {
      case 'channel_edit_qa_prompt': {
        const qaSystemPrompt = text.toLowerCase() === 'clear' ? null : text;
        await this.deps.channels.updateContentConfig(user.id, dialog.channelId, {
          qaSystemPrompt,
        });
        await this.deps.dialogs.clear(user.id);
        const dash = await this.deps.qa.getChannelQaDashboard(user.id, dialog.channelId);
        return renderChannelQaHub(dash, tr, tr('qa_prompt_saved'));
      }

      case 'qa_test_question': {
        await this.sendTyping(message.chat.id);
        const res = await this.deps.qa.testQaOnLatestPost(user.id, dialog.channelId, text);
        await this.deps.dialogs.clear(user.id);
        const ch = await this.deps.channels.getChannelForActor(user.id, dialog.channelId);
        return renderQaDryRunResult(ch, res, tr);
      }

      default:
        return null;
    }
  }
}

function formatGroupError(
  code: DiscussionGroupErrorCode,
  fallback: string | null,
  tr: Translator,
): string {
  switch (code) {
    case 'no_linked_group':
      return tr('qa_err_no_linked_group');
    case 'bot_not_in_group':
      return tr('qa_err_bot_not_in_group');
    case 'bot_cannot_send':
      return tr('qa_err_bot_cannot_send');
    case 'group_inaccessible':
      return tr('qa_err_group_inaccessible');
    default:
      return fallback ?? tr('qa_err_group_inaccessible');
  }
}

function parsePosInt(raw: string | undefined, fallback: number): number {
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : fallback;
}
