import type { InlineKeyboardButton, InlineKeyboardMarkup } from '@grammyjs/types';
import type { Logger } from '../ports.js';
import type { User, UserRepository } from '../storage/repositories.js';
import { type BotApi, TelegramApiError } from '../telegram/api.js';

export interface ScreenView {
  text: string;
  keyboard?: InlineKeyboardButton[][];
}

export function inlineButton(text: string, callbackData: string): InlineKeyboardButton {
  if (new TextEncoder().encode(callbackData).byteLength > 64) {
    throw new Error(`Telegram callback_data exceeds 64 bytes: ${callbackData}`);
  }
  return { text, callback_data: callbackData };
}

function toMarkup(rows?: InlineKeyboardButton[][]): InlineKeyboardMarkup | undefined {
  return rows && rows.length > 0 ? { inline_keyboard: rows } : undefined;
}

/**
 * Edit-in-place control panel manager.
 *
 * - On callback_query: edits the existing panel message in place (never sends a
 *   second message unless Telegram reports the old one is gone).
 * - On command (/start, /menu): cleans up the previous panel message (best effort)
 *   and sends one fresh panel at the bottom of the chat so it is immediately visible
 *   without leaving stale panels behind.
 */
export class PanelManager {
  constructor(
    private readonly api: BotApi,
    private readonly users: UserRepository,
    private readonly logger: Logger,
  ) {}

  async render(
    user: User,
    chatId: number,
    view: ScreenView,
    opts: { mode: 'edit' | 'fresh'; callbackMessageId?: number },
  ): Promise<number> {
    const replyMarkup = toMarkup(view.keyboard);
    const targetMessageId =
      opts.callbackMessageId ?? (user.panelChatId === chatId ? user.panelMessageId : null);

    if (opts.mode === 'edit' && targetMessageId !== null) {
      try {
        await this.api.call('editMessageText', {
          chat_id: chatId,
          message_id: targetMessageId,
          text: view.text,
          parse_mode: 'HTML',
          reply_markup: replyMarkup,
          link_preview_options: { is_disabled: true },
        });
        if (user.panelMessageId !== targetMessageId || user.panelChatId !== chatId) {
          await this.users.setPanelMessage(user.id, chatId, targetMessageId);
        }
        return targetMessageId;
      } catch (err) {
        if (err instanceof TelegramApiError && err.isNotModified) {
          return targetMessageId;
        }
        if (!(err instanceof TelegramApiError && err.isMessageGone)) {
          throw err;
        }
        // Old message disappeared — fall through to sending a new panel.
      }
    }

    if (opts.mode === 'fresh' && user.panelChatId === chatId && user.panelMessageId !== null) {
      try {
        await this.api.call('deleteMessage', {
          chat_id: chatId,
          message_id: user.panelMessageId,
        });
      } catch (err) {
        // Telegram rejects deletes older than 48h or already deleted; safe to ignore.
        if (!(err instanceof TelegramApiError && err.code === 400)) {
          this.logger.warn('panel.delete_old_failed', {
            userId: user.id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    const sent = await this.api.call('sendMessage', {
      chat_id: chatId,
      text: view.text,
      parse_mode: 'HTML',
      reply_markup: replyMarkup,
      link_preview_options: { is_disabled: true },
    });
    await this.users.setPanelMessage(user.id, chatId, sent.message_id);
    return sent.message_id;
  }
}
