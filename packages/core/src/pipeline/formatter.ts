import { validateTelegramHtml } from '../i18n/html-validator.js';
import type { MediaAttachment } from '../ingestion/types.js';
import type { ChannelContentConfig } from '../storage/phase3-repositories.js';
import { escapeAttr, escapeHtml } from '../telegram/html.js';

const TELEGRAM_TEXT_LIMIT = 4096;
const TELEGRAM_CAPTION_LIMIT = 1024;

/**
 * Check if raw title/body contains any channel blocked keyword (case-insensitive).
 * Runs BEFORE AI calls so unwanted items cost zero AI tokens.
 */
export function findBlockedKeyword(
  text: string,
  blockedKeywords: readonly string[],
): string | null {
  if (blockedKeywords.length === 0) return null;
  const hay = text.toLowerCase();
  for (const kw of blockedKeywords) {
    const needle = kw.trim().toLowerCase();
    if (needle && hay.includes(needle)) return kw.trim();
  }
  return null;
}

/** Normalize raw hashtags (English, Persian/Arabic, Unicode letters/digits/underscore) cleanly. */
export function formatHashtags(rawTags: readonly string[], maxHashtags: number): string[] {
  if (maxHashtags <= 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawTags) {
    if (out.length >= maxHashtags) break;
    const cleaned = raw
      .replace(/^#+/, '')
      .trim()
      .replace(/\s+/g, '_')
      .replace(/[^\p{L}\p{N}_]/gu, '');
    if (cleaned.length < 2) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(`#${cleaned.slice(0, 40)}`);
  }
  return out;
}

/**
 * Select media attachment from a discovered content item according to channel `mediaMode`.
 */
export function selectPostMedia(
  media: readonly MediaAttachment[],
  mediaMode: ChannelContentConfig['mediaMode'],
): { mediaType: 'photo' | 'video' | null; mediaUrl: string | null } {
  if (mediaMode === 'text_only' || media.length === 0) {
    return { mediaType: null, mediaUrl: null };
  }
  const firstImg = media.find((m) => m.type === 'image');
  if (mediaMode === 'photo_only') {
    return firstImg
      ? { mediaType: 'photo', mediaUrl: firstImg.url }
      : { mediaType: null, mediaUrl: null };
  }
  if (firstImg) return { mediaType: 'photo', mediaUrl: firstImg.url };
  const firstVid = media.find((m) => m.type === 'video');
  return firstVid
    ? { mediaType: 'video', mediaUrl: firstVid.url }
    : { mediaType: null, mediaUrl: null };
}

/**
 * Ensure arbitrary AI-generated or user-edited body text is 100% valid Telegram HTML.
 * If the text already passes `validateTelegramHtml`, preserve its rich formatting;
 * otherwise strip/escape safely so Telegram never rejects the message with 400 parse_mode error.
 */
export function ensureSafeTelegramHtml(raw: string, maxLength = 3500): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const check = validateTelegramHtml(trimmed, maxLength);
  if (check.valid) return trimmed;

  // Fallback: escape raw HTML entities so broken tags become harmless readable text
  const escaped = escapeHtml(trimmed);
  return escaped.length > maxLength ? `${escaped.slice(0, maxLength - 1)}…` : escaped;
}

export interface AssemblePostInput {
  title: string;
  bodyHtml: string;
  hashtags: readonly string[];
  sourceUrl: string | null;
  language: string;
  config: ChannelContentConfig;
  mediaType: 'photo' | 'video' | null;
  mediaUrl: string | null;
}

export interface AssembledPost {
  bodyHtml: string;
  hashtags: string[];
  renderedHtml: string;
  mediaType: 'photo' | 'video' | null;
  mediaUrl: string | null;
}

/**
 * Assemble final Telegram-ready HTML (headline + body + hashtags + source link + channel signature),
 * enforcing Telegram's 4096-char text limit and 1024-char media caption limit cleanly.
 */
export function assembleTelegramPost(input: AssemblePostInput): AssembledPost {
  const safeBody = ensureSafeTelegramHtml(input.bodyHtml, 3400);
  const safeTitle = escapeHtml(input.title.trim().slice(0, 220));
  const tags = formatHashtags(input.hashtags, input.config.maxHashtags);

  const footerParts: string[] = [];
  if (tags.length > 0) {
    footerParts.push(tags.map((t) => escapeHtml(t)).join(' '));
  }
  if (input.config.includeSourceLink && input.sourceUrl) {
    const label = input.language.toLowerCase().startsWith('fa') ? 'منبع' : 'Source';
    footerParts.push(`🔗 <a href="${escapeAttr(input.sourceUrl)}">${label}</a>`);
  }
  if (input.config.signature?.trim()) {
    const sigCheck = validateTelegramHtml(input.config.signature.trim(), 300);
    footerParts.push(
      sigCheck.valid ? input.config.signature.trim() : escapeHtml(input.config.signature.trim()),
    );
  }
  const footer = footerParts.length > 0 ? `\n\n${footerParts.join('\n')}` : '';

  // Avoid repeating headline if the AI body already opens with it
  const bodyPlainStart = safeBody
    .replace(/<[^>]+>/g, '')
    .trim()
    .slice(0, 60)
    .toLowerCase();
  const titleStart = input.title.trim().slice(0, 40).toLowerCase();
  const includeHeader =
    Boolean(safeTitle) && (!titleStart || !bodyPlainStart.startsWith(titleStart));
  const header = includeHeader ? `<b>${safeTitle}</b>\n\n` : '';

  let mediaType = input.mediaType;
  let mediaUrl = input.mediaUrl;
  let rendered = `${header}${safeBody}${footer}`;

  // Handle Telegram 1024-char caption limit for photos/videos
  if (mediaType && rendered.length > TELEGRAM_CAPTION_LIMIT) {
    if (input.config.mediaMode === 'auto') {
      // Auto mode gracefully sends full rich text post rather than chopping analytical content
      mediaType = null;
      mediaUrl = null;
    } else {
      rendered = fitWithinLimit(header, safeBody, footer, TELEGRAM_CAPTION_LIMIT);
    }
  }

  // Enforce absolute 4096-char Telegram text limit
  if (rendered.length > TELEGRAM_TEXT_LIMIT) {
    rendered = fitWithinLimit(header, safeBody, footer, TELEGRAM_TEXT_LIMIT);
  }

  // Final safety assertion: guaranteed valid Telegram HTML
  if (!validateTelegramHtml(rendered, TELEGRAM_TEXT_LIMIT).valid) {
    const plain = escapeHtml(rendered.replace(/<[^>]+>/g, ''));
    const cap = mediaType ? TELEGRAM_CAPTION_LIMIT : TELEGRAM_TEXT_LIMIT;
    rendered = plain.length > cap ? `${plain.slice(0, cap - 1)}…` : plain;
  }

  return {
    bodyHtml: safeBody,
    hashtags: tags,
    renderedHtml: rendered,
    mediaType,
    mediaUrl,
  };
}

function fitWithinLimit(header: string, bodyHtml: string, footer: string, limit: number): string {
  const budget = Math.max(40, limit - header.length - footer.length - 4);
  // Strip tags when truncating so we NEVER split an open HTML tag mid-way!
  const plainBody = bodyHtml.replace(/<[^>]+>/g, '');
  const truncated =
    plainBody.length > budget
      ? `${escapeHtml(plainBody.slice(0, budget - 1).trimEnd())}…`
      : escapeHtml(plainBody);
  const candidate = `${header}${truncated}${footer}`;
  return candidate.length <= limit ? candidate : candidate.slice(0, limit - 1);
}
