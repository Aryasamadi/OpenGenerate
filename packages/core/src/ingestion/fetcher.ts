import type { HttpFetch } from '../ports.js';
import { sha256Hex } from '../security/crypto.js';
import { compileSafeRegex, extractArticleFromHtml, extractHtmlSource } from './html.js';
import { parseJsonApi } from './json-api.js';
import type { ExtractedItem, SourceConfig, SourceCredentials, SourceKind } from './types.js';
import { assertPublicHttpUrl, canonicalizeUrl } from './url-guard.js';
import { parseFeed, parseSitemap, titleFromUrlSlug } from './xml.js';

const USER_AGENT = 'OpenGenerateBot/1.0 (+https://github.com/Aryasamadi/OpenGenerate)';
const MAX_SOURCE_BODY_BYTES = 5 * 1024 * 1024; // 5 MB per source response
const SOURCE_TIMEOUT_MS = 15_000;

const STD_B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeBase64Standard(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += STD_B64[(triple >> 18) & 63];
    out += STD_B64[(triple >> 12) & 63];
    out += i + 1 < bytes.length ? STD_B64[(triple >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? STD_B64[triple & 63] : '=';
  }
  return out;
}

function sanitizeHeaderValue(val: string): string {
  return val.replace(/[\r\n]+/g, ' ').trim();
}

export function buildSourceHeaders(
  kind: SourceKind,
  config: SourceConfig,
  creds: SourceCredentials | null,
  conditional?: { etag?: string | null; lastModified?: string | null },
): Record<string, string> {
  const accept =
    kind === 'api'
      ? 'application/json, text/plain;q=0.5'
      : kind === 'rss' || kind === 'sitemap'
        ? 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.2'
        : 'text/html, application/xhtml+xml;q=0.9, */*;q=0.2';

  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: accept,
    ...config.headers,
  };

  if (kind === 'api' && config.apiMethod === 'POST' && config.apiBody && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (conditional?.etag) {
    headers['If-None-Match'] = sanitizeHeaderValue(conditional.etag);
  }
  if (conditional?.lastModified) {
    headers['If-Modified-Since'] = sanitizeHeaderValue(conditional.lastModified);
  }

  if (creds) {
    switch (creds.authType) {
      case 'bearer':
        if (creds.token) headers.Authorization = `Bearer ${sanitizeHeaderValue(creds.token)}`;
        break;
      case 'api_key_header': {
        const name = (creds.headerName || 'X-API-Key').trim();
        if (/^[A-Za-z0-9-]+$/.test(name) && creds.token) {
          headers[name] = sanitizeHeaderValue(creds.token);
        }
        break;
      }
      case 'basic': {
        const user = creds.username ?? '';
        const pass = creds.password ?? '';
        headers.Authorization = `Basic ${encodeBase64Standard(`${user}:${pass}`)}`;
        break;
      }
      case 'custom_headers':
        if (creds.customHeaders) {
          for (const [k, v] of Object.entries(creds.customHeaders)) {
            const key = k.trim();
            if (/^[A-Za-z0-9-]+$/.test(key) && v) {
              headers[key] = sanitizeHeaderValue(v);
            }
          }
        }
        break;
      default:
        break;
    }
  }

  return headers;
}

export interface FetchExtractResult {
  httpStatus: number;
  notModified: boolean;
  etag: string | null;
  lastModified: string | null;
  items: ExtractedItem[];
  warnings: string[];
  elapsedMs: number;
}

export interface FetchSourceOptions {
  kind: SourceKind;
  url: string;
  config: SourceConfig;
  credentials: SourceCredentials | null;
  conditional?: { etag?: string | null; lastModified?: string | null };
  /** Optional predicate to skip full-article enrichment for already-seen dedupe hashes. */
  isAlreadySeen?: (dedupeHash: string) => Promise<boolean>;
  allowPrivateUrls?: boolean;
}

/**
 * Fetch and extract content items from any supported source kind:
 * RSS 2.0 / RSS 1.0 / Atom 1.0, JSON API, XML Sitemap (+ Sitemap Index), or Configurable HTML.
 */
export async function fetchAndExtractSource(
  httpFetch: HttpFetch,
  opts: FetchSourceOptions,
): Promise<FetchExtractResult> {
  const started = Date.now();
  const warnings: string[] = [];

  // Syntactic SSRF check before any outbound network call
  assertPublicHttpUrl(opts.url, { allowPrivate: opts.allowPrivateUrls });

  const headers = buildSourceHeaders(opts.kind, opts.config, opts.credentials, opts.conditional);
  const method = opts.kind === 'api' ? opts.config.apiMethod : 'GET';
  const body =
    opts.kind === 'api' && method === 'POST' ? (opts.config.apiBody ?? undefined) : undefined;

  const res = await httpFetch(opts.url, {
    method,
    headers,
    body,
    timeoutMs: SOURCE_TIMEOUT_MS,
    maxBytes: MAX_SOURCE_BODY_BYTES,
  });

  const etag = res.headers.get('etag');
  const lastModified = res.headers.get('last-modified');

  if (res.status === 304) {
    return {
      httpStatus: 304,
      notModified: true,
      etag: etag ?? opts.conditional?.etag ?? null,
      lastModified: lastModified ?? opts.conditional?.lastModified ?? null,
      items: [],
      warnings,
      elapsedMs: Math.max(0, Date.now() - started),
    };
  }

  if (!res.ok) {
    throw new Error(`Source HTTP ${res.status} error`);
  }

  const rawText = await res.text();
  const effectiveUrl = res.url || opts.url;
  let items: ExtractedItem[] = [];

  switch (opts.kind) {
    case 'rss': {
      items = parseFeed(rawText, effectiveUrl, opts.config.maxItemsPerPoll);
      const linkRegex = compileSafeRegex(opts.config.linkPattern);
      if (linkRegex) {
        items = items.filter((it) => it.url !== null && linkRegex.test(it.url));
      }
      break;
    }

    case 'api': {
      items = parseJsonApi(rawText, effectiveUrl, opts.config);
      const linkRegex = compileSafeRegex(opts.config.linkPattern);
      if (linkRegex) {
        items = items.filter((it) => it.url !== null && linkRegex.test(it.url));
      }
      break;
    }

    case 'html': {
      items = extractHtmlSource(rawText, effectiveUrl, opts.config);
      break;
    }

    case 'sitemap': {
      items = await extractSitemapSource(httpFetch, rawText, effectiveUrl, opts, warnings);
      break;
    }
  }

  // Optional full-article enrichment (bounded & skipping already-known items)
  if (opts.config.fetchFullArticle && opts.config.maxFullArticleFetches > 0 && items.length > 0) {
    let fetched = 0;
    for (let i = 0; i < items.length && fetched < opts.config.maxFullArticleFetches; i++) {
      const item = items[i]!;
      if (!item.url) continue;
      if (opts.isAlreadySeen) {
        const hash = await computeDedupeHash(item);
        if (await opts.isAlreadySeen(hash)) continue;
      }
      try {
        assertPublicHttpUrl(item.url, { allowPrivate: opts.allowPrivateUrls });
        const pageRes = await httpFetch(item.url, {
          method: 'GET',
          headers: buildSourceHeaders('html', opts.config, opts.credentials),
          timeoutMs: SOURCE_TIMEOUT_MS,
          maxBytes: MAX_SOURCE_BODY_BYTES,
        });
        if (!pageRes.ok) {
          warnings.push(`Article fetch HTTP ${pageRes.status} for ${item.url}`);
          continue;
        }
        const articleHtml = await pageRes.text();
        const extracted = extractArticleFromHtml(articleHtml, pageRes.url || item.url, {
          contentSelector: opts.config.contentSelector,
          titleSelector: opts.config.titleSelector,
          imageSelector: opts.config.imageSelector,
        });
        fetched++;
        items[i] = mergeArticleEnrichment(item, extracted);
      } catch (err) {
        warnings.push(
          `Article fetch failed for ${item.url}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  return {
    httpStatus: res.status,
    notModified: false,
    etag,
    lastModified,
    items,
    warnings,
    elapsedMs: Math.max(0, Date.now() - started),
  };
}

async function extractSitemapSource(
  httpFetch: HttpFetch,
  rawXml: string,
  baseUrl: string,
  opts: FetchSourceOptions,
  warnings: string[],
): Promise<ExtractedItem[]> {
  const parsed = parseSitemap(rawXml, baseUrl, 200);
  const entries = [...parsed.entries];

  if (parsed.kind === 'index') {
    const subUrls = parsed.subSitemaps.slice(0, opts.config.maxSubSitemaps);
    for (const subUrl of subUrls) {
      try {
        assertPublicHttpUrl(subUrl, { allowPrivate: opts.allowPrivateUrls });
        const subRes = await httpFetch(subUrl, {
          method: 'GET',
          headers: buildSourceHeaders('sitemap', opts.config, opts.credentials),
          timeoutMs: SOURCE_TIMEOUT_MS,
          maxBytes: MAX_SOURCE_BODY_BYTES,
        });
        if (!subRes.ok) {
          warnings.push(`Sub-sitemap HTTP ${subRes.status}: ${subUrl}`);
          continue;
        }
        const subParsed = parseSitemap(await subRes.text(), subRes.url || subUrl, 100);
        entries.push(...subParsed.entries);
      } catch (err) {
        warnings.push(
          `Sub-sitemap error (${subUrl}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    entries.sort((a, b) => (b.lastMod ?? 0) - (a.lastMod ?? 0));
  }

  const linkRegex = compileSafeRegex(opts.config.linkPattern);
  const filtered = linkRegex ? entries.filter((e) => linkRegex.test(e.url)) : entries;

  return filtered.slice(0, opts.config.maxItemsPerPoll).map((e) => ({
    externalId: null,
    url: e.url,
    title: e.title ?? titleFromUrlSlug(e.url),
    bodyText: '',
    summary: null,
    author: null,
    publishedAt: e.lastMod,
    media: e.images.map((u) => ({ type: 'image' as const, url: u })),
    tags: [],
  }));
}

function mergeArticleEnrichment(base: ExtractedItem, article: ExtractedItem): ExtractedItem {
  const media = [...base.media];
  const seen = new Set(media.map((m) => m.url));
  for (const m of article.media) {
    if (media.length >= 10 || seen.has(m.url)) continue;
    seen.add(m.url);
    media.push(m);
  }
  return {
    externalId: base.externalId,
    url: base.url ?? article.url,
    title:
      base.title && base.title !== base.url && !base.title.startsWith('http')
        ? base.title
        : article.title,
    bodyText: article.bodyText.length > base.bodyText.length ? article.bodyText : base.bodyText,
    summary: base.summary ?? article.summary,
    author: base.author ?? article.author,
    publishedAt: base.publishedAt ?? article.publishedAt,
    media,
    tags: base.tags.length > 0 ? base.tags : article.tags,
  };
}

// ---------------------------------------------------------------------------
// Deterministic Deduplication Hashing (Primary Identity + Content Fingerprint)
// ---------------------------------------------------------------------------

export function safeCanonicalizeUrl(raw: string | null): string | null {
  if (!raw) return null;
  try {
    return canonicalizeUrl(raw);
  } catch {
    return raw.trim();
  }
}

/**
 * Primary per-channel identity hash (enforced via UNIQUE(channel_id, dedupe_hash)).
 * Prefers canonical URL (so two sources pointing to the same article deduplicate cleanly),
 * falling back to externalId, then normalized title.
 */
export async function computeDedupeHash(item: {
  url: string | null;
  externalId: string | null;
  title: string;
}): Promise<string> {
  const canon = safeCanonicalizeUrl(item.url);
  if (canon) return sha256Hex(`url:${canon}`);
  if (item.externalId?.trim()) return sha256Hex(`ext:${item.externalId.trim()}`);
  return sha256Hex(`title:${normalizeTextForHash(item.title)}`);
}

/**
 * Secondary content fingerprint (normalized title + opening 500 chars of body) to detect
 * cross-source syndicated duplicates that have different URLs.
 */
export async function computeContentHash(title: string, bodyText: string): Promise<string | null> {
  const normTitle = normalizeTextForHash(title);
  const normBody = normalizeTextForHash(bodyText.slice(0, 600));
  const combined = `${normTitle}|${normBody.slice(0, 300)}`;
  if (combined.length < 20) return null;
  return sha256Hex(`cnt:${combined}`);
}

function normalizeTextForHash(input: string): string {
  return input
    .toLowerCase()
    .replace(/(?:\u200c|\u200d|[\p{P}\p{S}])+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
