import type { Message, User as TgUser } from '@grammyjs/types';
import type { QaTriggerMode } from '../storage/phase3-repositories.js';

/** Telegram system account ID used for auto-forwarded channel posts. */
export const TELEGRAM_SERVICE_USER_ID = 777000;
/** Telegram anonymous group admin pseudo-user ID (`@GroupAnonymousBot`). */
export const TELEGRAM_ANONYMOUS_ADMIN_ID = 1087968824;

export interface ChannelForwardOrigin {
  channelChatId: number;
  channelMessageId: number | null;
}

export interface ExtractedQuestion {
  matched: boolean;
  cleanedQuestion: string;
  usedExplicitTrigger: boolean;
  /** True when the message explicitly mentions `OpenGenerate`, `@<botUsername>`, or `/ask`. */
  mentionedBot: boolean;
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
 * Parse and validate an incoming group message.
 * - Detects explicit mentions of `OpenGenerate` (case-insensitive, with or without `@`, or Persian
 *   `اوپن‌جنریت` / `اوپن جنریت`), `@<botUsername>`, or `/ask`.
 * - Ignores empty messages, sticker/emoji-only reactions, and unrelated group commands.
 * - Strips trigger prefixes/mentions so the LLM receives a clean user question.
 */
export function extractQuestionText(
  message: Message,
  botUsername: string | null,
  triggerMode: QaTriggerMode,
): ExtractedQuestion {
  const raw = (message.text ?? message.caption ?? '').trim();
  if (!raw) {
    return {
      matched: false,
      cleanedQuestion: '',
      usedExplicitTrigger: false,
      mentionedBot: false,
      reason: 'empty',
    };
  }

  let working = raw;
  let usedExplicitTrigger = false;
  let mentionedBot = false;

  // Handle slash commands: allow `/ask` (optionally with `@botUsername`), ignore other group bot commands.
  if (working.startsWith('/')) {
    const cmdMatch = /^\/([a-z0-9_]+)(?:@([a-z0-9_]+))?(?:\s+([\s\S]*))?$/i.exec(working);
    if (!cmdMatch) {
      return {
        matched: false,
        cleanedQuestion: '',
        usedExplicitTrigger: false,
        mentionedBot: false,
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
        mentionedBot: false,
        reason: 'other_command',
      };
    }
    if (targetBot && botUsername && targetBot !== botUsername.toLowerCase()) {
      return {
        matched: false,
        cleanedQuestion: '',
        usedExplicitTrigger: false,
        mentionedBot: false,
        reason: 'other_command',
      };
    }
    usedExplicitTrigger = true;
    mentionedBot = true;
    working = (cmdMatch[3] ?? '').trim();
  }

  // Check Telegram mention entities (handles exact @botUsername or @OpenGenerate anywhere in text)
  const entities = message.entities ?? message.caption_entities ?? [];
  for (const ent of entities) {
    if (ent.type === 'mention') {
      const slice = raw.slice(ent.offset, ent.offset + ent.length).toLowerCase();
      if (
        (botUsername && slice === `@${botUsername.toLowerCase()}`) ||
        slice === '@opengenerate' ||
        slice.startsWith('@opengenerate')
      ) {
        mentionedBot = true;
        usedExplicitTrigger = true;
      }
    }
  }

  // Detect and strip @botUsername mention if present
  if (botUsername) {
    const mentionRe = new RegExp(
      `(^|[\\s,،:؛(])@${escapeRegExp(botUsername)}(?=$|[\\s.,،:?؟!)])`,
      'gi',
    );
    if (mentionRe.test(working)) {
      mentionedBot = true;
      usedExplicitTrigger = true;
      working = working.replace(mentionRe, '$1').replace(/\s+/g, ' ').trim();
    }
  }

  // Detect and strip brand name `OpenGenerate` / `@OpenGenerate` (case-insensitive)
  const brandRe = /(^|[\s,،:؛(])@?opengenerate(?=$|[\s.,،:?؟!)])/gi;
  if (brandRe.test(working)) {
    mentionedBot = true;
    usedExplicitTrigger = true;
    working = working.replace(brandRe, '$1').replace(/\s+/g, ' ').trim();
  }

  // Strip leading punctuation left behind after removing a mention (e.g. "OpenGenerate، توضیح بده")
  working = working.replace(/^[,،:؛\-–—]+\s*/, '').trim();

  // Recognize trailing question mark (English `?` or Persian/Arabic `؟`) as an explicit question signal
  if (!usedExplicitTrigger && /[?؟]\s*$/.test(working)) {
    usedExplicitTrigger = true;
  }

  if (countMeaningfulChars(working) < 2) {
    return {
      matched: false,
      cleanedQuestion: '',
      usedExplicitTrigger,
      mentionedBot,
      reason: 'too_short',
    };
  }

  if (triggerMode === 'mention' && !usedExplicitTrigger) {
    return {
      matched: false,
      cleanedQuestion: '',
      usedExplicitTrigger: false,
      mentionedBot,
      reason: 'trigger_required',
    };
  }

  const cleanedQuestion = working.slice(0, 1200).trim();
  return {
    matched: true,
    cleanedQuestion,
    usedExplicitTrigger,
    mentionedBot,
  };
}

export function formatAskerName(from: TgUser): string {
  if (from.username) return `@${from.username}`.slice(0, 80);
  const full = [from.first_name, from.last_name].filter(Boolean).join(' ').trim();
  return (full || `User ${from.id}`).slice(0, 80);
}
