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
  isDuplicate: boolean;
}

export const STYLE_INSTRUCTIONS: Record<Channel['contentConfig']['style'], string> = {
  news: 'Clear, objective, journalistic newsroom style with a sharp lead, complete sentences, and natural editorial flow.',
  concise: 'Crisp, scannable, well-written prose delivering key facts clearly with zero fluff.',
  detailed:
    'Informative, analytical reporting with clear context, cause-and-effect explanation, and well-structured paragraphs.',
  casual: 'Engaging, fluent, conversational tone that reads naturally like a skilled human editor.',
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
 *  1. `body`: a concise, complete, fluent channel summary/caption (strictly <= 700 chars so
 *     title + body + inline "بیشتر…" link + optional hashtags/signature fit Telegram's 1024-char
 *     photo/video caption limit). Must convey what happened and why it matters with complete sentences.
 *  2. `deep_article`: a genuinely expanded, well-structured full report (2000–3600 chars, max 3900)
 *     delivered inside the bot when readers click the inline "بیشتر…" / "More…" link.
 */
export function buildProcessingPrompt(
  channel: Channel,
  item: Pick<ContentItem, 'title' | 'bodyText' | 'summary' | 'canonicalUrl' | 'author' | 'tags'>,
  opts?: { recentTitles?: readonly string[] },
): { systemPrompt: string; messages: AiChatMessage[] } {
  const cfg = channel.contentConfig;
  const langName = resolvePromptLanguage(channel.language);
  const isFa = isPersianLanguage(channel.language);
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

  const recentTitles = (opts?.recentTitles ?? []).filter((t) => t.trim().length > 0).slice(0, 8);
  const dedupeLine =
    recentTitles.length > 0
      ? [
          'DUPLICATE & FRESHNESS CHECK:',
          'The channel recently published posts with these headlines:',
          ...recentTitles.map((t, i) => `  ${i + 1}. ${t}`),
          'If the source article merely repeats one of these exact stories without a genuinely new development, set `"is_duplicate": true`. Otherwise set `"is_duplicate": false`.',
        ].join('\n')
      : 'Set `"is_duplicate": false`.';

  const persianQualityRules = isFa
    ? [
        'PERSIAN WRITING EXCELLENCE (MANDATORY):',
        '- Write fluent, natural, standard contemporary Persian — NEVER awkward literal translationese or robotic phrasing.',
        '- Every sentence MUST be grammatically complete with a proper verb. NEVER output fragmented, verbless headline chains or bare keyword lists.',
        '- Use proper Persian punctuation (، ؛ «») and clean spacing/half-space (نیم‌فاصله) where natural (e.g. «می‌شود»، «به‌روزرسانی»، «هوش مصنوعی»).',
      ].join('\n')
    : '';

  const deepArticleRule = cfg.continueReadingEnabled
    ? [
        '2. `deep_article` (Expanded Bot Report — 2000 to 3600 characters, strictly <= 3900):',
        '   - MUST BE SUBSTANTIALLY RICHER AND DISTINCT from `body` — NEVER repeat `body` verbatim or just pad it with filler!',
        '   - Expand on the full story with clear, categorized sections and comfortable paragraph spacing (`\\n\\n`):',
        '     • <b>📌 تصویر کلی ماجرا</b> (or equivalent in target language): fuller background and context not covered in the short channel summary.',
        '     • <b>🔍 جزئیات و ابعاد مهم</b>: clear explanation in complete sentences (with ▫️ bullets only where genuinely structured, each a full clear sentence — never naked keywords).',
        '     • <blockquote>...</blockquote>: one key fact, figure, or official statement grounded in the source.',
        '     • <b>💡 پیامدها و اهمیت موضوع</b>: why this matters and what changes next.',
        '   - Ground EVERY fact strictly in the source content (never invent numbers, quotes, or dates).',
      ].join('\n')
    : '2. `deep_article`: set to `""` (empty string) because full-article deep links are disabled for this channel.';

  const systemPrompt = [
    `You are an elite Telegram editorial director for the channel "${channel.title}".`,
    `Write EVERY output field (title, body, deep_article, summary, category, hashtags) in: ${langName}.`,
    styleDirective,
    persianQualityRules,
    '',
    'EDITORIAL QUALITY & STRICT PROHIBITIONS (CRITICAL):',
    '- Write clear, informative, human-quality prose with clean paragraph breaks (`\\n\\n`).',
    '- Explain the subject clearly; NEVER just dump a list of buzzwords, fragmented titles, or incomplete verbless phrases.',
    '- NEVER add fluff, vague clichés, robotic intros ("در دنیای امروز..."), or repetitive filler.',
    '- NEVER mention or name-drop news websites/agencies inside the text unless the source itself is central to the story.',
    '- NEVER append SEO keyword lists, tag blocks ("کلمات کلیدی:", "کلیدواژه‌ها:", "Keywords:"), or hashtags inside `body` or `deep_article`.',
    '- NEVER write promotional/clickbait call-to-action lines such as "تحلیل کامل و جزئیات هر حادثه در گزارش جامع ما 👇", "برای مطالعه بیشتر کلیک کنید", or "در گزارش کامل بخوانید 👇". The platform appends a clean "بیشتر…" / "More…" link automatically when enabled.',
    '- Use ONLY valid Telegram HTML tags: <b>, <i>, <u>, <code>, <blockquote> (or <blockquote expandable>).',
    '- NEVER use Markdown (**bold**, ## headings, ```) or unsupported HTML tags (<p>, <br>, <div>, <ul>, <li>, <h1>). Use real newlines (`\\n`) for spacing.',
    '- Do NOT include hashtags, source URLs, "More / بیشتر" links, or channel signatures inside `body` or `deep_article`.',
    '',
    'YOU MUST PRODUCE TWO DISTINCT CONTENT PIECES:',
    '1. `body` (Channel Summary / Media Caption — STRICTLY 360 to 680 characters including HTML tags):',
    '   - Concise, accurate, engaging, and COMPLETE in conveying the core meaning: the reader must clearly understand WHAT happened, the key detail, and WHY it matters — without needing to click away just to understand the basic news.',
    '   - Open directly with the core news in a clear, complete sentence (do NOT repeat `title` verbatim at the start).',
    '   - Organize into 2–3 short, well-spaced paragraphs (or 1 crisp lead paragraph + 2 full-sentence highlights with <b>bold lead-ins</b>).',
    '   - End cleanly on a factual sentence — NO clickbait CTA or pointing-down emoji!',
    deepArticleRule,
    '',
    dedupeLine,
    hashtagLine,
    topicsLine,
    adLine,
    customLine,
    '',
    'Respond strictly with a single valid JSON object matching this exact schema:',
    '{',
    '  "title": "clear, compelling headline (max 140 chars)",',
    '  "body": "concise yet complete Telegram HTML channel summary (360-680 chars, no CTA/SEO)",',
    '  "deep_article": "distinct, expanded, categorized Telegram HTML full report (2000-3600 chars, no CTA/SEO)",',
    '  "summary": "1-2 sentence factual summary",',
    '  "category": "single short category name",',
    '  "hashtags": ["tag1", "tag2"],',
    '  "relevance_score": 85,',
    '  "is_ad": false,',
    '  "ad_reason": null,',
    '  "is_duplicate": false',
    '}',
  ]
    .filter((l) => l !== undefined && l !== '')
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
  const isDuplicate = obj.is_duplicate === true || obj.isDuplicate === true;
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
    isDuplicate,
  };
}
