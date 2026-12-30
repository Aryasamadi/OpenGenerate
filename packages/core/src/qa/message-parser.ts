import type { Message, User as TgUser } from '@grammyjs/types';
import type { QaTriggerMode } from '../storage/phase3-repositories.js';

/** Telegram system account ID used for auto-forwarded channel posts. */
export const TELEGRAM_SERVICE_USER_ID = 777000;

export interface ChannelForwardOrigin {
  channelChatId: number;
  channelMessageId: number | null;
}

export interface ExtractedQuestion {
  matched: boolean;
  cleanedQuestion: string;
  usedExplicitTrigger: boolean;
  reason?: 'empty' | 'too_short' | 'other_command' | 'trigger_required';
}

/**
 * Extract the source channel chat ID and original channel message ID from a Telegram
 * auto-forwarded channel post inside a linked discussion group.
 * Supports Bot API 7.0+ `forward_origin`, `sender_chat` + `is_automatic_forward`,
 * and legacy `forward_from_chat` / `forward_from_message_id` fields.
 */
export function extractChannelForwardOrigin(message: Message): ChannelForwardOrigin | null {
  if (message.forward_origin && message.forward_origin.type === 'channel') {
    const msgId =
      typeof message.forward_origin.message_id === 'number' &&
      Number.isSafeInteger(message.forward_origin.message_id) &&
      message.forward_origin.message_id > 0
        ? message.forward_origin.message_id
        : null;
    return {
      channelChatId: message.forward_origin.chat.id,
      channelMessageId: msgId,
    };
  }

  // Defensive fallback for legacy Bot API webhook payloads
  const raw = message as unknown as Record<string, unknown>;
  const fwdChat = raw.forward_from_chat as { id?: unknown; type?: unknown } | undefined;
  if (fwdChat && fwdChat.type === 'channel' && typeof fwdChat.id === 'number') {
    const rawMsgId = raw.forward_from_message_id;
    const msgId =
      typeof rawMsgId === 'number' && Number.isSafeInteger(rawMsgId) && rawMsgId > 0
        ? rawMsgId
        : null;
    return { channelChatId: fwdChat.id, channelMessageId: msgId };
  }

  if (
    message.is_automatic_forward === true &&
    message.sender_chat &&
    message.sender_chat.type === 'channel'
  ) {
    return { channelChatId: message.sender_chat.id, channelMessageId: null };
  }

  return null;
}

/** Count Unicode letters and digits so pure emoji/punctuation reactions are ignored cleanly. */
export function countMeaningfulChars(text: string): number {
  const matches = text.match(/[\p{L}\p{N}]/gu);
  return matches ? matches.length : 0;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Parse and validate an incoming discussion-group reply against channel `qaTriggerMode`.
 * - Ignores empty messages, sticker/emoji-only reactions, and unrelated moderation commands.
 * - Accepts `/ask`, `/ask@botusername`, `@botusername`, or trailing `?`/`؟` as explicit triggers.
 * - Strips trigger prefixes/mentions so the LLM receives a clean user question.
 */
export function extractQuestionText(
  message: Message,
  botUsername: string | null,
  triggerMode: QaTriggerMode,
): ExtractedQuestion {
  const raw = (message.text ?? message.caption ?? '').trim();
  if (!raw) {
    return { matched: false, cleanedQuestion: '', usedExplicitTrigger: false, reason: 'empty' };
  }

  let working = raw;
  let usedExplicitTrigger = false;

  // Handle slash commands: allow `/ask` (optionally with `@botUsername`), ignore other group bot commands.
  if (working.startsWith('/')) {
    const cmdMatch = /^\/([a-z0-9_]+)(?:@([a-z0-9_]+))?(?:\s+([\s\S]*))?$/i.exec(working);
    if (!cmdMatch) {
      return {
        matched: false,
        cleanedQuestion: '',
        usedExplicitTrigger: false,
        reason: 'other_command',
      };
    }
    const cmd = cmdMatch[1]!.toLowerCase();
    const targetBot = cmdMatch[2]?.toLowerCase() ?? null;
    if (cmd !== 'ask') {
      return {
        matched: false,
        cleanedQuestion: '',
        usedExplicitTrigger: false,
        reason: 'other_command',
      };
    }
    if (targetBot && botUsername && targetBot !== botUsername.toLowerCase()) {
      return {
        matched: false,
        cleanedQuestion: '',
        usedExplicitTrigger: false,
        reason: 'other_command',
      };
    }
    usedExplicitTrigger = true;
    working = (cmdMatch[3] ?? '').trim();
  }

  // Detect and strip @botUsername mention if present
  if (botUsername) {
    const mentionRe = new RegExp(
      `(^|\\s)@${escapeRegExp(botUsername)}(?=\\b|\\s|$|[.,:?؟!])`,
      'gi',
    );
    if (mentionRe.test(working)) {
      usedExplicitTrigger = true;
      working = working.replace(mentionRe, '$1').replace(/\s+/g, ' ').trim();
    }
  }

  // Recognize trailing question mark (English `?` or Persian/Arabic `؟`) as an explicit question signal
  if (!usedExplicitTrigger && /[?؟]\s*$/.test(working)) {
    usedExplicitTrigger = true;
  }

  if (countMeaningfulChars(working) < 2) {
    return {
      matched: false,
      cleanedQuestion: '',
      usedExplicitTrigger,
      reason: 'too_short',
    };
  }

  if (triggerMode === 'mention' && !usedExplicitTrigger) {
    return {
      matched: false,
      cleanedQuestion: '',
      usedExplicitTrigger: false,
      reason: 'trigger_required',
    };
  }

  const cleanedQuestion = working.slice(0, 1200).trim();
  return {
    matched: true,
    cleanedQuestion,
    usedExplicitTrigger,
  };
}

export function formatAskerName(from: TgUser): string {
  if (from.username) return `@${from.username}`.slice(0, 80);
  const full = [from.first_name, from.last_name].filter(Boolean).join(' ').trim();
  return (full || `User ${from.id}`).slice(0, 80);
}
