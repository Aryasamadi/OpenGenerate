import type { AiChatMessage } from '../ai/types.js';
import type { Channel } from '../storage/phase3-repositories.js';
import type { ContentItem } from '../storage/phase4-repositories.js';

export interface AiProcessedContent {
  title: string;
  body: string;
  deepArticle: string | null;
  summary: string;
  category: string;
  hashtags: string[];
  relevanceScore: number;
  isAd: boolean;
  adReason: string | null;
}

export const STYLE_INSTRUCTIONS: Record<Channel['contentConfig']['style'], string> = {
  news: 'Clear, objective, journalistic newsroom style with a sharp, punchy lead and crisp structure.',
  concise: 'Ultra-concise, scannable key takeaways with punchy phrasing and zero fluff.',
  detailed:
    'Informative, analytical breakdown with strong context, implications, and structured points.',
  casual: 'Engaging, friendly, conversational tone that feels natural and lively to readers.',
  formal: 'Professional, polished, authoritative editorial tone suitable for executive readers.',
};

/** Resolve a channel's free-form or ISO language setting into an explicit prompt language directive. */
export function resolvePromptLanguage(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'Persian (Farsi)';
  const lower = trimmed.toLowerCase();
  if (lower === 'fa' || lower === 'fa-ir') return 'Persian (Farsi)';
  if (lower === 'en' || lower === 'en-us' || lower === 'en-gb') return 'English';
  if (lower === 'ar') return 'Arabic';
  if (lower === 'ru') return 'Russian';
  if (lower === 'it') return 'Italian';
  if (lower === 'tr') return 'Turkish';
  if (lower === 'de') return 'German';
  if (lower === 'fr') return 'French';
  if (lower === 'es') return 'Spanish';
  return trimmed;
}

/** Check whether a free-form or ISO language label refers to Persian / Farsi. */
export function isPersianLanguage(raw: string): boolean {
  const lower = raw.trim().toLowerCase();
  return (
    lower.startsWith('fa') ||
    lower.includes('persian') ||
    lower.includes('farsi') ||
    lower.includes('فارسی') ||
    lower.includes('پارسی')
  );
}

/**
 * Build channel-aware system & user prompts instructing the AI to craft TWO distinct,
 * publication-grade Telegram HTML outputs:
 *  1. `body`: a visually structured, hook-driven channel post/caption (strictly <= 720 chars so
 *     title + body + inline "More" link + hashtags + signature always fit inside Telegram's 1024-char
 *     photo/video caption limit).
 *  2. `deep_article`: a DIFFERENT, substantially richer, well-categorized deep-dive article (target
 *     2200–3700 chars, max 3900) delivered inside the bot when readers click the inline "More" link.
 */
export function buildProcessingPrompt(
  channel: Channel,
  item: Pick<ContentItem, 'title' | 'bodyText' | 'summary' | 'canonicalUrl' | 'author' | 'tags'>,
): { systemPrompt: string; messages: AiChatMessage[] } {
  const cfg = channel.contentConfig;
  const langName = resolvePromptLanguage(channel.language);
  const styleDirective = cfg.customStyle?.trim()
    ? `Custom Channel Writing Style: ${cfg.customStyle.trim()}`
    : `Writing Style: ${STYLE_INSTRUCTIONS[cfg.style]}`;

  const topicsLine =
    cfg.topics.length > 0
      ? `Target channel topics: ${cfg.topics.join(', ')}. Score relevance_score (0-100) strictly against these topics.`
      : 'No narrow topic restriction is set; score relevance_score (0-100) based on informational value and reader interest.';

  const adLine = cfg.adFilterEnabled
    ? 'Detect advertisements, sponsored promos, affiliate spam, gambling/crypto shilling, or pure marketing pitches (`is_ad: true`, explain in `ad_reason`).'
    : 'Set `is_ad: false` unless the content is pure spam.';

  const hashtagLine =
    cfg.hashtagsEnabled && cfg.maxHashtags > 0
      ? `Generate up to ${cfg.maxHashtags} relevant hashtags without the # symbol (use underscores for multi-word tags, matching the output language).`
      : 'Hashtags are disabled for this channel: return `"hashtags": []`.';

  const customLine = cfg.aiPrompt
    ? `\nAdditional Channel Editorial Instructions (follow carefully):\n${cfg.aiPrompt}`
    : '';

  const deepArticleRule = cfg.continueReadingEnabled
    ? [
        '2. `deep_article` (Full Bot Deep-Dive Article — 2000 to 3700 characters, strictly <= 3900):',
        '   - MUST BE DISTINCT AND MUCH RICHER than `body` — NEVER just repeat or paste `body` verbatim!',
        '   - Structure it into clear, categorized, scannable sections using refined Telegram HTML:',
        '     • An engaging opening executive overview (<b>📌 ...</b>)',
        '     • Core breakdown & key points with neat bullets (▫️ / 🔹) and bold lead-ins',
        '     • A standout quote, statistic, or key insight inside <blockquote>...</blockquote>',
        '     • Deeper context, implications, or practical takeaways (<b>🔎 ...</b> / <b>💡 ...</b>)',
        '     • Optional subtle closing note in <i>...</i> or key terms/numbers in <code>...</code>',
        '   - Ground all facts strictly in the source content (never fabricate statistics, quotes, or dates).',
      ].join('\n')
    : '2. `deep_article`: set to `""` (empty string) because full-article deep links are disabled for this channel.';

  const systemPrompt = [
    `You are an elite Telegram editorial director for the channel "${channel.title}".`,
    `Write EVERY output field (title, body, deep_article, summary, category, hashtags) in: ${langName}.`,
    styleDirective,
    '',
    'VISUAL PRESENTATION & FORMATTING EXCELLENCE (CRITICAL):',
    '- Never output plain, flat, monotonous walls of text. Every post must look curated, airy, scannable, and editorial-grade.',
    '- Use ONLY valid Telegram HTML tags: <b>, <i>, <u>, <code>, <blockquote> (or <blockquote expandable>).',
    '- NEVER use Markdown (**bold**, ## headings, ```) or unsupported HTML tags (<p>, <br>, <div>, <ul>, <li>, <h1>). Use real newlines (`\\n`) for spacing.',
    '- Do NOT include hashtags, source URLs, "More / بیشتر" links, or channel signatures inside `body` or `deep_article` — those are appended automatically.',
    '',
    'YOU MUST PRODUCE TWO DISTINCT CONTENT PIECES:',
    '1. `body` (Channel Photo/Video Caption — STRICTLY 350 to 700 characters including HTML tags):',
    '   - Concise, magnetic, well-structured teaser designed to look stunning under a channel photo/video.',
    '   - Open with a strong, crisp hook sentence (do NOT repeat `title` verbatim at the start).',
    '   - Use clean visual rhythm: 2–3 tight bullet highlights (▫️ or 🔹) with <b>bold lead-in</b>, or a short <blockquote> takeaway.',
    '   - Leave readers genuinely curious to tap the inline "More / بیشتر" link for the full deep analysis.',
    deepArticleRule,
    '',
    hashtagLine,
    topicsLine,
    adLine,
    customLine,
    '',
    'Respond strictly with a single valid JSON object matching this exact schema:',
    '{',
    '  "title": "compelling, crisp headline (max 140 chars)",',
    '  "body": "formatted Telegram HTML channel caption (<= 700 chars)",',
    '  "deep_article": "distinct, rich, categorized Telegram HTML full analysis (2000-3700 chars)",',
    '  "summary": "1-2 sentence concise summary",',
    '  "category": "single short category name",',
    '  "hashtags": ["tag1", "tag2"],',
    '  "relevance_score": 85,',
    '  "is_ad": false,',
    '  "ad_reason": null',
    '}',
  ]
    .filter((l) => l !== undefined)
    .join('\n');

  const bodyClip = (item.bodyText || item.summary || '').slice(0, 10_000);
  const userContent = [
    `Original Title: ${item.title}`,
    item.author ? `Author: ${item.author}` : null,
    item.canonicalUrl ? `Source URL: ${item.canonicalUrl}` : null,
    item.tags.length > 0 ? `Source Tags: ${item.tags.join(', ')}` : null,
    '',
    'Source Content:',
    bodyClip || '(no body text provided)',
  ]
    .filter((l) => l !== null)
    .join('\n');

  return {
    systemPrompt,
    messages: [{ role: 'user', content: userContent }],
  };
}

/** Validate and normalize AI JSON output into a strongly typed `AiProcessedContent`. */
export function validateProcessedOutput(raw: unknown): AiProcessedContent {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Expected a JSON object from AI processor.');
  }
  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === 'string' ? obj.title.trim() : '';
  const body = typeof obj.body === 'string' ? obj.body.trim() : '';
  if (!title || !body) {
    throw new Error('AI JSON output must contain non-empty "title" and "body" strings.');
  }

  const rawDeep = obj.deep_article ?? obj.deepArticle;
  const deepArticle =
    typeof rawDeep === 'string' && rawDeep.trim().length > 0 ? rawDeep.trim().slice(0, 3900) : null;

  const summary =
    typeof obj.summary === 'string' && obj.summary.trim()
      ? obj.summary.trim().slice(0, 600)
      : body.replace(/<[^>]+>/g, '').slice(0, 280);
  const category =
    typeof obj.category === 'string' && obj.category.trim()
      ? obj.category.trim().slice(0, 60)
      : 'General';
  const hashtags = Array.isArray(obj.hashtags)
    ? obj.hashtags
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .map((x) => x.trim())
        .slice(0, 15)
    : [];

  const scoreRaw = Number(obj.relevance_score ?? obj.relevanceScore ?? 75);
  const relevanceScore = Number.isFinite(scoreRaw)
    ? Math.min(100, Math.max(0, Math.round(scoreRaw)))
    : 75;

  const isAd = obj.is_ad === true || obj.isAd === true;
  const adReasonRaw = obj.ad_reason ?? obj.adReason;
  const adReason =
    typeof adReasonRaw === 'string' && adReasonRaw.trim() ? adReasonRaw.trim().slice(0, 200) : null;

  return {
    title: title.slice(0, 240),
    body: body.slice(0, 3800),
    deepArticle,
    summary,
    category,
    hashtags,
    relevanceScore,
    isAd,
    adReason,
  };
}
