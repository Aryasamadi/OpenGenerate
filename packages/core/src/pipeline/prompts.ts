import type { AiChatMessage } from '../ai/types.js';
import type { Channel } from '../storage/phase3-repositories.js';
import type { ContentItem } from '../storage/phase4-repositories.js';

export interface AiProcessedContent {
  title: string;
  body: string;
  summary: string;
  category: string;
  hashtags: string[];
  relevanceScore: number;
  isAd: boolean;
  adReason: string | null;
}

const STYLE_INSTRUCTIONS: Record<Channel['contentConfig']['style'], string> = {
  news: 'Clear, objective journalistic news tone with a sharp lead sentence.',
  concise: 'Ultra-concise bullet points or tight summary highlighting key takeaways.',
  detailed: 'Informative, analytical breakdown with clear structure and context.',
  casual: 'Engaging, conversational, reader-friendly tone.',
  formal: 'Professional, polished, authoritative editorial tone.',
};

/**
 * Build channel-aware system & user prompts instructing the AI to summarize/rewrite,
 * classify, score relevance (0-100), detect advertisements, and generate clean Telegram HTML.
 */
export function buildProcessingPrompt(
  channel: Channel,
  item: Pick<ContentItem, 'title' | 'bodyText' | 'summary' | 'canonicalUrl' | 'author' | 'tags'>,
): { systemPrompt: string; messages: AiChatMessage[] } {
  const cfg = channel.contentConfig;
  const langName = channel.language.toLowerCase().startsWith('fa')
    ? 'Persian (Farsi)'
    : channel.language.toLowerCase().startsWith('en')
      ? 'English'
      : channel.language;

  const topicsLine =
    cfg.topics.length > 0
      ? `Target channel topics: ${cfg.topics.join(', ')}. Score relevance_score (0-100) strictly against these topics.`
      : 'No narrow topic restriction is set; score relevance_score (0-100) based on informational value and quality.';

  const adLine = cfg.adFilterEnabled
    ? 'Detect advertisements, sponsored promos, affiliate spam, gambling/crypto shilling, or pure marketing pitches (`is_ad: true`, explain in `ad_reason`).'
    : 'Set `is_ad: false` unless the content is pure spam.';

  const customLine = cfg.aiPrompt
    ? `\nAdditional Channel Editorial Instructions:\n${cfg.aiPrompt}`
    : '';

  const systemPrompt = [
    `You are an expert Telegram editorial assistant for the channel "${channel.title}".`,
    `Write all output fields (title, body, summary, category, hashtags) in ${langName}.`,
    `Writing style: ${STYLE_INSTRUCTIONS[cfg.style]}`,
    `Target length: at most ${cfg.maxWords} words.`,
    `Generate up to ${cfg.maxHashtags} relevant hashtags without the # symbol (use underscores for multi-word tags).`,
    topicsLine,
    adLine,
    'For `body`, you may use simple Telegram HTML tags ONLY: <b>, <i>, <code>, <blockquote>. Never use <h1>, <p>, <br>, <div>, or markdown syntax.',
    'Do NOT include hashtags, source URLs, or channel signatures inside `body` — they are appended automatically.',
    customLine,
    '',
    'Respond strictly with a single JSON object matching this exact schema:',
    '{',
    '  "title": "short engaging headline",',
    '  "body": "formatted Telegram post body",',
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

  const bodyClip = (item.bodyText || item.summary || '').slice(0, 8000);
  const userContent = [
    `Original Title: ${item.title}`,
    item.author ? `Author: ${item.author}` : null,
    item.canonicalUrl ? `Source URL: ${item.canonicalUrl}` : null,
    item.tags.length > 0 ? `Source Tags: ${item.tags.join(', ')}` : null,
    '',
    'Content:',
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
    summary,
    category,
    hashtags,
    relevanceScore,
    isAd,
    adReason,
  };
}
