import type { InlineKeyboardButton, InlineKeyboardMarkup } from '@grammyjs/types';
import type { Logger } from '../ports.js';
import type { User, UserRepository } from '../storage/repositories.js';
import { type BotApi, TelegramApiError } from '../telegram/api.js';

export interface ScreenView {
  text: string;
  keyboard?: InlineKeyboardButton[][];
  disableWebPagePreview?: boolean;
}

export function inlineButton(text: string, callbackData: string): InlineKeyboardButton {
  if (new TextEncoder().encode(callbackData).byteLength > 64) {
    throw new Error(`Telegram callback_data exceeds 64 bytes: ${callbackData}`);
  }
  return { text, callback_data: callbackData };
}

export function urlButton(text: string, url: string): InlineKeyboardButton {
  return { text, url };
}

/** Build a compact Prev / "page/total" / Next row when there is more than one page. */
export function paginationRow(
  page: number,
  totalPages: number,
  makeCallback: (targetPage: number) => string,
  prevLabel: string,
  nextLabel: string,
): InlineKeyboardButton[] {
  if (totalPages <= 1) return [];
  const row: InlineKeyboardButton[] = [];
  if (page > 1) row.push(inlineButton(prevLabel, makeCallback(page - 1)));
  row.push(inlineButton(`${page} / ${totalPages}`, 'noop'));
  if (page < totalPages) row.push(inlineButton(nextLabel, makeCallback(page + 1)));
  return row;
}

function toMarkup(rows?: InlineKeyboardButton[][]): InlineKeyboardMarkup | undefined {
  const nonEmpty = rows?.filter((r) => r.length > 0);
  return nonEmpty && nonEmpty.length > 0 ? { inline_keyboard: nonEmpty } : undefined;
}

/** Truncate overly long text safely below Telegram's 4096-char limit without leaving broken HTML. */
function clampText(text: string): string {
  if (text.length <= 4000) return text;
  // Fall back to stripping HTML if we had to hard-truncate an unexpectedly huge string.
  const plain = text.replace(/<[^>]+>/g, '');
  return `${plain.slice(0, 3990)}…`;
}

/**
 * Edit-in-place control panel manager.
 *
 * - On callback_query: edits the existing panel message in place (never sends a
 *   second message unless Telegram reports the old one is gone).
 * - On command or after user text input: cleans up the previous panel message (best effort)
 *   and sends one fresh panel at the bottom of the chat so it stays visible without clutter.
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
    opts: { mode: 'edit' | 'fresh'; callbackMessageId?: number; preservePrevious?: boolean },
  ): Promise<number> {
    const replyMarkup = toMarkup(view.keyboard);
    const text = clampText(view.text);
    const targetMessageId =
      opts.callbackMessageId ?? (user.panelChatId === chatId ? user.panelMessageId : null);

    if (opts.mode === 'edit' && targetMessageId !== null) {
      try {
        await this.api.call('editMessageText', {
          chat_id: chatId,
          message_id: targetMessageId,
          text,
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

    if (
      opts.mode === 'fresh' &&
      !opts.preservePrevious &&
      user.panelChatId === chatId &&
      user.panelMessageId !== null
    ) {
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
      text,
      parse_mode: 'HTML',
      reply_markup: replyMarkup,
      link_preview_options: { is_disabled: true },
    });
    await this.users.setPanelMessage(user.id, chatId, sent.message_id);
    return sent.message_id;
  }
}
