import { htmlToPlainText, isUsableMediaUrl, parseDateToUnix } from './html.js';
import type { ExtractedItem, MediaAttachment, SourceConfig } from './types.js';
import { resolveHttpUrl } from './url-guard.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const AUTO_ITEMS_KEYS = [
  'items',
  'articles',
  'data',
  'results',
  'posts',
  'entries',
  'hits',
  'records',
];

/**
 * Safely traverse nested objects/arrays using dot/bracket paths with fallback alternatives
 * separated by `|` (e.g. `content.rendered|body|description`).
 * Blocks `__proto__`/`constructor`/`prototype` to eliminate prototype pollution.
 */
export function getJsonPath(root: unknown, expr: string | null): unknown {
  if (!expr || root === null || root === undefined) return undefined;
  const alternatives = expr
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);

  for (const path of alternatives) {
    const val = evaluateSinglePath(root, path);
    if (val !== undefined && val !== null && val !== '') return val;
  }
  return undefined;
}

function evaluateSinglePath(root: unknown, path: string): unknown {
  if (path === '$' || path === '.') return root;
  const normalized = path.replace(/^\$\.?/, '').replace(/\[(\d+)\]/g, '.$1');
  const segments = normalized.split('.').filter(Boolean);
  let cur: unknown = root;
  for (const seg of segments) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    if (FORBIDDEN_KEYS.has(seg)) return undefined;
    if (Array.isArray(cur)) {
      if (!/^\d+$/.test(seg)) return undefined;
      cur = cur[Number(seg)];
    } else {
      const rec = cur as Record<string, unknown>;
      if (!Object.hasOwn(rec, seg)) return undefined;
      cur = rec[seg];
    }
  }
  return cur;
}

function asString(val: unknown): string | null {
  if (typeof val === 'string') return val.trim() || null;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  return null;
}

function asStringArray(val: unknown): string[] {
  if (Array.isArray(val)) {
    return val
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object' && 'name' in item && typeof item.name === 'string') {
          return item.name.trim();
        }
        return '';
      })
      .filter(Boolean)
      .slice(0, 15);
  }
  if (typeof val === 'string') {
    return val
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 15);
  }
  return [];
}

/** Extract normalized content items from a JSON API response. */
export function parseJsonApi(
  jsonText: string,
  baseUrl: string,
  config: SourceConfig,
): ExtractedItem[] {
  let root: unknown;
  try {
    root = JSON.parse(jsonText);
  } catch (err) {
    throw new Error(
      `Invalid JSON API response: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  let rawList: unknown[];
  if (config.itemsPath) {
    const located = getJsonPath(root, config.itemsPath);
    rawList = Array.isArray(located)
      ? located
      : located && typeof located === 'object'
        ? [located]
        : [];
  } else if (Array.isArray(root)) {
    rawList = root;
  } else if (root && typeof root === 'object') {
    let found: unknown[] | null = null;
    for (const k of AUTO_ITEMS_KEYS) {
      const candidate = (root as Record<string, unknown>)[k];
      if (Array.isArray(candidate)) {
        found = candidate;
        break;
      }
      if (candidate && typeof candidate === 'object') {
        for (const k2 of AUTO_ITEMS_KEYS) {
          const nested = (candidate as Record<string, unknown>)[k2];
          if (Array.isArray(nested)) {
            found = nested;
            break;
          }
        }
        if (found) break;
      }
    }
    rawList = found ?? [root];
  } else {
    rawList = [];
  }

  const items: ExtractedItem[] = [];
  for (const entry of rawList) {
    if (items.length >= config.maxItemsPerPoll) break;
    if (!entry || typeof entry !== 'object') continue;

    const externalId = asString(getJsonPath(entry, config.idPath ?? 'id|guid|uuid|slug'));
    const rawTitle = asString(
      getJsonPath(entry, config.titlePath ?? 'title.rendered|title|headline|name|subject'),
    );
    const rawUrl = asString(
      getJsonPath(entry, config.urlPath ?? 'url|link|permalink|webUrl|html_url'),
    );
    const rawBody = asString(
      getJsonPath(
        entry,
        config.bodyPath ?? 'content.rendered|content|body|text|articleBody|description',
      ),
    );
    const rawSummary = asString(
      getJsonPath(entry, config.summaryPath ?? 'summary|excerpt.rendered|excerpt|description|lead'),
    );
    const author = asString(
      getJsonPath(entry, config.authorPath ?? 'author.name|author|byline|creator'),
    );
    const rawDate = getJsonPath(
      entry,
      config.datePath ?? 'publishedAt|published_at|pubDate|date|created_at|updatedAt',
    );
    const publishedAt = parseDateToUnix(
      typeof rawDate === 'number' || typeof rawDate === 'string' ? rawDate : null,
    );

    const url = rawUrl ? resolveHttpUrl(baseUrl, rawUrl) : null;
    const title = rawTitle ? htmlToPlainText(rawTitle, 300) : (url ?? '');
    const bodyText = rawBody
      ? htmlToPlainText(rawBody)
      : rawSummary
        ? htmlToPlainText(rawSummary)
        : '';
    const summary = rawSummary ? htmlToPlainText(rawSummary, 1000) : bodyText.slice(0, 500) || null;
    if (!title && !url && !bodyText) continue;

    const media: MediaAttachment[] = [];
    const seen = new Set<string>();
    const addMedia = (type: 'image' | 'video', val: unknown) => {
      const s = asString(val);
      if (!s) return;
      const u = resolveHttpUrl(baseUrl, s);
      if (!u || seen.has(u) || media.length >= 10) return;
      if (!isUsableMediaUrl(u, type)) return;
      seen.add(u);
      media.push({ type, url: u });
    };

    const imgVal = getJsonPath(
      entry,
      config.imagePath ??
        'image.url|image|urlToImage|thumbnail|cover|featured_image|featured_media_url|og_image|media.0.url',
    );
    if (Array.isArray(imgVal)) {
      for (const x of imgVal)
        addMedia(
          'image',
          typeof x === 'object' && x && 'url' in x ? (x as { url: unknown }).url : x,
        );
    } else {
      addMedia('image', imgVal);
    }

    const vidVal = getJsonPath(entry, config.videoPath ?? 'video.url|video|videoUrl|video_url|mp4');
    addMedia('video', vidVal);

    const tags = asStringArray(getJsonPath(entry, config.tagsPath ?? 'tags|categories|keywords'));

    items.push({
      externalId,
      url,
      title: title || 'Untitled',
      bodyText,
      summary,
      author,
      publishedAt,
      media,
      tags,
    });
  }

  return items;
}
