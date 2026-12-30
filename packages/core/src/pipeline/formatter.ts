import { validateTelegramHtml } from '../i18n/html-validator.js';
import { isUsableMediaUrl } from '../ingestion/html.js';
import type { MediaAttachment } from '../ingestion/types.js';
import type { ChannelContentConfig } from '../storage/phase3-repositories.js';
import { escapeAttr, escapeHtml } from '../telegram/html.js';
import { isPersianLanguage } from './prompts.js';

export const TELEGRAM_TEXT_LIMIT = 4096;
export const TELEGRAM_CAPTION_LIMIT = 1024;

export interface MediaCandidate {
  mediaType: 'photo' | 'video';
  mediaUrl: string;
}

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
 * Build an ordered list of valid, non-duplicate media candidates for a post.
 * Filters out SVGs/icons/logos/placeholders and avoids repeating site-wide banner URLs
 * already published on recent channel posts.
 */
export function selectPostMediaCandidates(
  media: readonly MediaAttachment[],
  mediaMode: ChannelContentConfig['mediaMode'],
  recentMediaUrls?: ReadonlySet<string>,
): MediaCandidate[] {
  if (mediaMode === 'text_only' || media.length === 0) {
    return [];
  }

  const seen = new Set<string>();
  const directVideos: MediaCandidate[] = [];
  const photos: MediaCandidate[] = [];

  for (const item of media) {
    if (!item.url || seen.has(item.url)) continue;
    seen.add(item.url);
    if (recentMediaUrls?.has(item.url)) continue;
    if (item.type === 'video') {
      if (mediaMode === 'photo_only') continue;
      if (isUsableMediaUrl(item.url, 'video')) {
        directVideos.push({ mediaType: 'video', mediaUrl: item.url });
      }
    } else if (item.type === 'image') {
      if (isUsableMediaUrl(item.url, 'image', { alt: item.alt })) {
        photos.push({ mediaType: 'photo', mediaUrl: item.url });
      }
    }
  }

  if (mediaMode === 'photo_only') {
    return photos;
  }
  // In `auto` mode, prefer an explicit direct video file if attached, with hero photos as fallback
  return [...directVideos, ...photos];
}

/**
 * Select the primary media attachment from a discovered content item according to channel `mediaMode`.
 */
export function selectPostMedia(
  media: readonly MediaAttachment[],
  mediaMode: ChannelContentConfig['mediaMode'],
  recentMediaUrls?: ReadonlySet<string>,
): { mediaType: 'photo' | 'video' | null; mediaUrl: string | null } {
  const first = selectPostMediaCandidates(media, mediaMode, recentMediaUrls)[0];
  return first
    ? { mediaType: first.mediaType, mediaUrl: first.mediaUrl }
    : { mediaType: null, mediaUrl: null };
}

const PROMO_CTA_LINE_RE =
  /^(?:(?:📌|👇|🔻|🔹|▫️|📖|👉|🔗|✨)*\s*)?(?:تحلیل کامل(?:\s+و\s+جزئیات)?|جزئیات کامل(?:\s+این\s+خبر)?|گزارش جامع ما|برای\s+(?:مطالعه|خواندن|مشاهده)\s+(?:گزارش|متن|جزئیات)\s+(?:کامل|بیشتر)|ادامه\s+مطلب\s+(?:در|را\s+در)\s+لینک|read\s+the\s+full\s+(?:report|analysis|story)\s+below).*$/iu;

const SEO_BLOCK_LINE_RE =
  /^(?:(?:🏷️|🔑|📌|▫️|•|-)*\s*)?(?:کلمات\s+کلیدی|کلیدواژه‌ها|کلیدواژه|برچسب‌ها|تگ‌ها|keywords|seo\s*keywords|tags)\s*[:：]/iu;

/** Strip trailing SEO keyword dumps and cliché promotional CTA lines if an LLM emits them. */
export function stripPromotionalAndSeoFluff(text: string): string {
  const lines = text.split('\n');
  const kept: string[] = [];
  for (const line of lines) {
    const plain = line.replace(/<[^>]+>/g, '').trim();
    if (!plain) {
      kept.push(line);
      continue;
    }
    if (SEO_BLOCK_LINE_RE.test(plain)) {
      // Drop SEO keyword line and anything that follows only if we're near the end
      if (kept.length >= 2) break;
      continue;
    }
    if (PROMO_CTA_LINE_RE.test(plain)) {
      continue;
    }
    // Also strip pointing-down promotional lines ending with 👇 mentioning گزارش/لینک
    if (plain.includes('👇') && /(?:گزارش|لینک|جزئیات|تحلیل|بخوانید|کلیک)/u.test(plain)) {
      continue;
    }
    kept.push(line);
  }
  return kept
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Normalize common AI formatting quirks (e.g. `<br>`, `<p>`, `**bold**`, `` `code` ``) into clean
 * Telegram HTML without altering valid HTML tags, and strip promotional/SEO clutter.
 */
export function normalizeAiTelegramHtml(raw: string): string {
  let s = raw.trim();
  if (!s) return '';
  const fence = /^```(?:html)?\s*\n([\s\S]*?)\n?```$/i.exec(s);
  if (fence) s = fence[1]!.trim();

  s = s
    .replace(/\r\n?/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p\b[^>]*>/gi, '\n\n')
    .replace(/<\/?p\b[^>]*>/gi, '\n')
    .replace(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi, '\n<b>$1</b>\n')
    .replace(/<li\b[^>]*>/gi, '▫️ ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<\/?(?:ul|ol|div|section|article|span)\b[^>]*>/gi, '');

  // Convert accidental markdown bold/inline-code in text segments outside HTML tags
  s = s
    .replace(/\*\*([^*\n]{1,200})\*\*/g, '<b>$1</b>')
    .replace(/`([^`\n]{1,120})`/g, '<code>$1</code>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return stripPromotionalAndSeoFluff(s);
}

/**
 * Truncate valid Telegram HTML to at most `maxLength` characters while preserving tags and
 * cleanly closing any open tags so Telegram never rejects the markup.
 */
export function truncateTelegramHtmlSafe(html: string, maxLength: number): string {
  if (html.length <= maxLength) return html;
  if (maxLength <= 16) {
    const plain = escapeHtml(html.replace(/<[^>]+>/g, ''));
    return plain.length <= maxLength ? plain : `${plain.slice(0, Math.max(1, maxLength - 1))}…`;
  }

  const stack: string[] = [];
  let out = '';
  let i = 0;

  const closingLen = () => stack.reduce((acc, tag) => acc + tag.length + 3, 0);

  while (i < html.length) {
    const ch = html[i]!;
    if (ch === '<') {
      const close = html.indexOf('>', i + 1);
      if (close === -1) break;
      const token = html.slice(i, close + 1);
      const inner = token.slice(1, -1).trim();
      const isClose = inner.startsWith('/');
      const name = (isClose ? inner.slice(1) : inner).split(/\s+/)[0]!.toLowerCase();

      if (isClose) {
        if (out.length + token.length + closingLen() - (name.length + 3) > maxLength) break;
        out += token;
        if (stack[stack.length - 1] === name) stack.pop();
      } else {
        // Reserve room for closing this tag plus ellipsis
        const nextReserve = closingLen() + name.length + 3 + 2;
        if (out.length + token.length + nextReserve > maxLength) break;
        out += token;
        stack.push(name);
      }
      i = close + 1;
      continue;
    }

    // Consume HTML entity atomically so `&amp;` is never sliced in half
    if (ch === '&') {
      const semi = html.indexOf(';', i + 1);
      if (semi !== -1 && semi - i <= 10) {
        const ent = html.slice(i, semi + 1);
        if (out.length + ent.length + closingLen() + 1 > maxLength) break;
        out += ent;
        i = semi + 1;
        continue;
      }
    }

    if (out.length + 1 + closingLen() + 1 > maxLength) break;
    out += ch;
    i++;
  }

  // Trim trailing whitespace/partial word cleanly when outside a tag
  if (!out.endsWith('>')) {
    const lastSpace = out.lastIndexOf(' ');
    const lastTagClose = out.lastIndexOf('>');
    if (lastSpace > lastTagClose + 12 && out.length - lastSpace < 24) {
      out = out.slice(0, lastSpace);
    }
    out = out.replace(/[\s,،:;؛-]+$/u, '');
  }

  const closed = `${out}…${[...stack]
    .reverse()
    .map((t) => `</${t}>`)
    .join('')}`;
  if (closed.length <= maxLength && validateTelegramHtml(closed, maxLength).valid) {
    return closed;
  }

  // Guaranteed-safe plain-text fallback
  const plain = escapeHtml(html.replace(/<[^>]+>/g, ''));
  return plain.length <= maxLength ? plain : `${plain.slice(0, maxLength - 1).trimEnd()}…`;
}

/**
 * Ensure arbitrary AI-generated or user-edited body text is 100% valid Telegram HTML.
 * Normalizes common AI quirks first; preserves rich formatting when valid, or escapes safely.
 */
export function ensureSafeTelegramHtml(raw: string, maxLength = 3800): string {
  const normalized = normalizeAiTelegramHtml(raw);
  if (!normalized) return '';
  if (validateTelegramHtml(normalized, maxLength).valid) return normalized;
  if (normalized.length > maxLength && validateTelegramHtml(normalized, 20_000).valid) {
    return truncateTelegramHtmlSafe(normalized, maxLength);
  }

  // Fallback: escape raw HTML entities so broken tags become harmless readable text
  const escaped = escapeHtml(raw.trim());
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
  /** Optional bot deep-link URL rendered inline at the bottom as "بیشتر…" / "More…" (NOT a button!). */
  continueReadingUrl?: string | null;
}

export interface AssembledPost {
  bodyHtml: string;
  hashtags: string[];
  renderedHtml: string;
  mediaType: 'photo' | 'video' | null;
  mediaUrl: string | null;
}

/**
 * Assemble final Telegram-ready channel HTML:
 *   Headline + Rich Formatted Body + Inline "بیشتر / More" link + Optional Hashtags/Source/Signature
 *
 * Enforces Telegram's 1024-char media caption limit WITHOUT dropping photos/videos in `auto` mode,
 * preserving rich HTML formatting cleanly via `truncateTelegramHtmlSafe`.
 */
export function assembleTelegramPost(input: AssemblePostInput): AssembledPost {
  const safeBody = ensureSafeTelegramHtml(input.bodyHtml, 3400);
  const safeTitle = escapeHtml(input.title.trim().slice(0, 180));
  const tags =
    input.config.hashtagsEnabled === false
      ? []
      : formatHashtags(input.hashtags, input.config.maxHashtags);
  const isFa = isPersianLanguage(input.language);

  const footerParts: string[] = [];
  if (input.continueReadingUrl) {
    const moreLabel = isFa ? 'بیشتر…' : 'More…';
    footerParts.push(`▫️ <a href="${escapeAttr(input.continueReadingUrl)}"><b>${moreLabel}</b></a>`);
  }
  if (tags.length > 0) {
    footerParts.push(tags.map((t) => escapeHtml(t)).join(' '));
  }
  if (input.config.includeSourceLink && input.sourceUrl && !input.continueReadingUrl) {
    const label = isFa ? 'منبع' : 'Source';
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

  const mediaType = input.mediaType;
  const mediaUrl = input.mediaUrl;
  const limit = mediaType ? TELEGRAM_CAPTION_LIMIT : TELEGRAM_TEXT_LIMIT;

  let rendered = `${header}${safeBody}${footer}`;
  if (rendered.length > limit) {
    rendered = fitWithinLimit(header, safeBody, footer, limit);
  }

  // Final safety assertion: guaranteed valid Telegram HTML within exact Telegram limit
  if (!validateTelegramHtml(rendered, limit).valid) {
    const plain = escapeHtml(rendered.replace(/<[^>]+>/g, ''));
    rendered = plain.length > limit ? `${plain.slice(0, limit - 1)}…` : plain;
  }

  return {
    bodyHtml: safeBody,
    hashtags: tags,
    renderedHtml: rendered,
    mediaType,
    mediaUrl,
  };
}

/**
 * Assemble a rich, categorized deep-link article (up to ~3900 chars) displayed inside the bot
 * when a reader taps the inline "بیشتر / More" link in the channel post.
 */
export function formatDeepArticleHtml(opts: {
  title: string;
  deepArticleHtml: string | null;
  channelBodyHtml: string;
  summary: string | null;
  category: string | null;
  rawSourceText: string | null;
  language: string;
}): string {
  const isFa = isPersianLanguage(opts.language);
  const cleanDeep = opts.deepArticleHtml ? ensureSafeTelegramHtml(opts.deepArticleHtml, 3750) : '';

  // Best case: AI produced a dedicated, rich, distinct deep-dive article
  if (cleanDeep.length >= 120) {
    const catBadge =
      opts.category && opts.category !== 'General'
        ? `📂 <b>${escapeHtml(opts.category)}</b>\n\n`
        : '';
    return truncateTelegramHtmlSafe(`${catBadge}${cleanDeep}`, 3850);
  }

  // Structured fallback when AI returned only a short body (e.g. compact model or mock)
  const sections: string[] = [];
  if (opts.category && opts.category !== 'General') {
    sections.push(`📂 <b>${escapeHtml(opts.category)}</b>`);
  }
  if (opts.summary?.trim()) {
    const sumHdr = isFa ? '📌 <b>خلاصه کلیدی</b>' : '📌 <b>Key Summary</b>';
    sections.push(`${sumHdr}\n<blockquote>${escapeHtml(opts.summary.trim())}</blockquote>`);
  }
  const safeChannelBody = ensureSafeTelegramHtml(opts.channelBodyHtml, 1400);
  if (safeChannelBody) {
    const ovHdr = isFa ? '🔎 <b>نگاه دقیق‌تر</b>' : '🔎 <b>Overview</b>';
    sections.push(`${ovHdr}\n${safeChannelBody}`);
  }
  const raw = (opts.rawSourceText ?? '').trim();
  const postPlainLen = safeChannelBody.replace(/<[^>]+>/g, '').trim().length;
  if (raw.length > postPlainLen + 80) {
    const detHdr = isFa ? '📖 <b>جزئیات کامل گزارش</b>' : '📖 <b>Full Report Details</b>';
    const budget = Math.max(400, 3700 - sections.join('\n\n').length - detHdr.length - 10);
    const clip = raw.length > budget ? `${raw.slice(0, budget - 1).trimEnd()}…` : raw;
    sections.push(`${detHdr}\n${escapeHtml(clip)}`);
  }
  return sections.join('\n\n') || safeChannelBody || escapeHtml(opts.title);
}

function fitWithinLimit(header: string, bodyHtml: string, footer: string, limit: number): string {
  const budget = Math.max(40, limit - header.length - footer.length - 2);
  const trimmedBody = truncateTelegramHtmlSafe(bodyHtml, budget);
  const candidate = `${header}${trimmedBody}${footer}`;
  if (candidate.length <= limit && validateTelegramHtml(candidate, limit).valid) {
    return candidate;
  }
  const plainBody = bodyHtml.replace(/<[^>]+>/g, '');
  const truncated =
    plainBody.length > budget
      ? `${escapeHtml(plainBody.slice(0, budget - 1).trimEnd())}…`
      : escapeHtml(plainBody);
  const fallback = `${header}${truncated}${footer}`;
  return fallback.length <= limit ? fallback : `${fallback.slice(0, limit - 1)}…`;
}
