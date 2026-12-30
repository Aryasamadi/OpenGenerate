/**
 * Pure-JS Persian + English semantic/near-duplicate story detector.
 * Catches cross-source rewrites, modified headlines, and repeated coverage of the
 * same news event without external dependencies (fully tgcloud-safe).
 */

const STOPWORDS = new Set([
  // Persian high-frequency function words
  'و',
  'در',
  'به',
  'از',
  'که',
  'این',
  'است',
  'را',
  'با',
  'های',
  'برای',
  'آن',
  'یک',
  'شود',
  'شد',
  'می',
  'های',
  'ها',
  'بود',
  'دارد',
  'کند',
  'کرد',
  'بر',
  'تا',
  'نیز',
  'هم',
  'یا',
  'اما',
  'اگر',
  'پس',
  'وی',
  'او',
  'ما',
  'شما',
  'خود',
  'هر',
  'همه',
  'بین',
  'روی',
  'زیر',
  'نزد',
  'پیش',
  'بعد',
  'قبل',
  'درباره',
  'مورد',
  'طریق',
  'توسط',
  'های',
  'کرده',
  'شده',
  'خواهد',
  'باید',
  'می‌شود',
  'می‌کند',
  'استفاده',
  'اعلام',
  'گزارش',
  'خبر',
  'جدید',
  // English high-frequency stopwords
  'the',
  'a',
  'an',
  'and',
  'or',
  'but',
  'in',
  'on',
  'at',
  'to',
  'for',
  'of',
  'with',
  'by',
  'from',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'have',
  'has',
  'had',
  'do',
  'does',
  'did',
  'will',
  'would',
  'could',
  'should',
  'may',
  'might',
  'this',
  'that',
  'these',
  'those',
  'it',
  'its',
  'as',
  'about',
  'into',
  'over',
  'after',
  'before',
  'between',
  'under',
  'new',
  'says',
  'said',
  'report',
  'news',
  'how',
  'why',
  'what',
  'when',
  'where',
  'who',
]);

const UPDATE_SIGNALS =
  /\b(?:breaking|update|updated|correction|developing|official|confirmed)\b|(?:فوری|تکمیلی|به‌روزرسانی|بروزرسانی|اصلاحیه|واکنش|نسخه\s+جدید|تغییر\s+جدید)/iu;

const PERSIAN_DIGITS: Record<string, string> = {
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
};

/** Normalize Persian/Arabic/Latin text into a canonical comparable form. */
export function normalizeTextForSimilarity(input: string): string {
  if (!input) return '';
  return input
    .replace(/<[^>]+>/g, ' ')
    .replace(/[۰-۹٠-٩]/g, (d) => PERSIAN_DIGITS[d] ?? d)
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ۀ/g, 'ه')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // Arabic/Persian diacritics & tatweel
    .replace(/(?:\u200c|\u200d|\u200e|\u200f)/g, ' ') // ZWNJ/ZWJ/BiDi controls
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Tokenize text into meaningful content words (excluding stopwords and tiny tokens). */
export function extractSignificantTokens(input: string, maxTokens = 80): Set<string> {
  const norm = normalizeTextForSimilarity(input);
  const out = new Set<string>();
  if (!norm) return out;
  for (const raw of norm.split(' ')) {
    if (out.size >= maxTokens) break;
    const tok = stripSimpleSuffix(raw);
    if (tok.length < 2) continue;
    if (STOPWORDS.has(tok) || STOPWORDS.has(raw)) continue;
    out.add(tok);
  }
  return out;
}

function stripSimpleSuffix(token: string): string {
  // Light Persian plural/possessive suffix normalization so "گوشی‌ها" matches "گوشی"
  if (token.length >= 5 && token.endsWith('های')) return token.slice(0, -3);
  if (token.length >= 4 && token.endsWith('ها')) return token.slice(0, -2);
  if (token.length >= 5 && /^[a-z]+s$/.test(token) && !token.endsWith('ss')) {
    return token.slice(0, -1);
  }
  return token;
}

function charTrigrams(text: string): Set<string> {
  const compact = text.replace(/\s+/g, ' ').trim();
  const out = new Set<string>();
  if (compact.length < 3) {
    if (compact) out.add(compact);
    return out;
  }
  const lim = Math.min(compact.length - 2, 160);
  for (let i = 0; i < lim; i++) {
    out.add(compact.slice(i, i + 3));
  }
  return out;
}

function setOverlapMetrics(
  a: ReadonlySet<string>,
  b: ReadonlySet<string>,
): { shared: number; jaccard: number; containment: number; dice: number } {
  if (a.size === 0 || b.size === 0) {
    return { shared: 0, jaccard: 0, containment: 0, dice: 0 };
  }
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let shared = 0;
  for (const item of small) {
    if (large.has(item)) shared++;
  }
  const union = a.size + b.size - shared;
  return {
    shared,
    jaccard: union > 0 ? shared / union : 0,
    containment: small.size > 0 ? shared / small.size : 0,
    dice: (2 * shared) / (a.size + b.size),
  };
}

function extractNumericTokens(normText: string): Set<string> {
  const out = new Set<string>();
  for (const m of normText.matchAll(/\b\d+(?:\.\d+)?\b/g)) {
    // Ignore tiny single-digit numbers (1..9) that appear everywhere
    if (m[0]!.length >= 2) out.add(m[0]!);
  }
  return out;
}

export interface StoryComparable {
  title: string;
  bodyText?: string | null;
  summary?: string | null;
  canonicalUrl?: string | null;
}

export interface StoryDuplicateCheck {
  duplicate: boolean;
  score: number;
  reason?: 'same_url' | 'similar_title' | 'cross_source_overlap' | 'similar_body';
}

/**
 * Determine whether `candidate` covers the same news story as `existing`, even if
 * published by a different source with a rewritten headline or different URL.
 */
export function isDuplicateStory(
  candidate: StoryComparable,
  existing: StoryComparable,
): StoryDuplicateCheck {
  if (
    candidate.canonicalUrl &&
    existing.canonicalUrl &&
    candidate.canonicalUrl === existing.canonicalUrl
  ) {
    return { duplicate: true, score: 1, reason: 'same_url' };
  }

  const normTitleA = normalizeTextForSimilarity(candidate.title);
  const normTitleB = normalizeTextForSimilarity(existing.title);
  if (!normTitleA || !normTitleB) {
    return { duplicate: false, score: 0 };
  }
  if (normTitleA === normTitleB) {
    return { duplicate: true, score: 1, reason: 'similar_title' };
  }

  const titleTokA = extractSignificantTokens(normTitleA, 30);
  const titleTokB = extractSignificantTokens(normTitleB, 30);
  const titleMetrics = setOverlapMetrics(titleTokA, titleTokB);
  const triMetrics = setOverlapMetrics(charTrigrams(normTitleA), charTrigrams(normTitleB));

  const bodyA = `${candidate.title} ${(candidate.summary ?? '').slice(0, 400)} ${(candidate.bodyText ?? '').slice(0, 900)}`;
  const bodyB = `${existing.title} ${(existing.summary ?? '').slice(0, 400)} ${(existing.bodyText ?? '').slice(0, 900)}`;
  const bodyTokA = extractSignificantTokens(bodyA, 80);
  const bodyTokB = extractSignificantTokens(bodyB, 80);
  const bodyMetrics = setOverlapMetrics(bodyTokA, bodyTokB);

  const combinedScore = Math.max(
    titleMetrics.jaccard,
    titleMetrics.containment * 0.9,
    triMetrics.dice * 0.95,
    bodyMetrics.jaccard,
  );

  // Allow genuinely distinct follow-up developments (e.g. new version/figure + breaking update signal)
  const hasUpdateSignal = UPDATE_SIGNALS.test(candidate.title);
  if (hasUpdateSignal && bodyMetrics.containment < 0.55) {
    const numsA = extractNumericTokens(normTitleA);
    const numsB = extractNumericTokens(normTitleB);
    let hasNewNumber = false;
    for (const n of numsA) {
      if (!numsB.has(n)) {
        hasNewNumber = true;
        break;
      }
    }
    if (hasNewNumber && titleMetrics.jaccard < 0.72) {
      return { duplicate: false, score: combinedScore };
    }
  }

  // 1. Strongly matching headlines (paraphrase / minor rewording)
  if (
    (titleMetrics.shared >= 3 &&
      (titleMetrics.jaccard >= 0.52 || titleMetrics.containment >= 0.72)) ||
    (triMetrics.dice >= 0.72 && titleMetrics.shared >= 2)
  ) {
    return { duplicate: true, score: combinedScore, reason: 'similar_title' };
  }

  // 2. Cross-source rewrite: moderately overlapping title + overlapping story facts
  if (
    titleMetrics.shared >= 2 &&
    (titleMetrics.containment >= 0.42 || triMetrics.dice >= 0.45) &&
    bodyMetrics.shared >= 5 &&
    (bodyMetrics.containment >= 0.42 || bodyMetrics.jaccard >= 0.3)
  ) {
    return { duplicate: true, score: combinedScore, reason: 'cross_source_overlap' };
  }

  // 3. Completely different headline, but substantially identical story body/facts
  if (bodyMetrics.shared >= 8 && (bodyMetrics.jaccard >= 0.48 || bodyMetrics.containment >= 0.65)) {
    return { duplicate: true, score: combinedScore, reason: 'similar_body' };
  }

  return { duplicate: false, score: combinedScore };
}

/** Find the first recent story in `existingList` that duplicates `candidate`, if any. */
export function findDuplicateStory<T extends StoryComparable>(
  candidate: StoryComparable,
  existingList: readonly T[],
): { match: T; check: StoryDuplicateCheck } | null {
  for (const existing of existingList) {
    const check = isDuplicateStory(candidate, existing);
    if (check.duplicate) {
      return { match: existing, check };
    }
  }
  return null;
}
