export type SourceKind = 'rss' | 'api' | 'sitemap' | 'html';

export type SourceAuthType = 'none' | 'bearer' | 'api_key_header' | 'basic' | 'custom_headers';

export interface SourceCredentials {
  authType: SourceAuthType;
  token?: string;
  headerName?: string;
  username?: string;
  password?: string;
  customHeaders?: Record<string, string>;
}

export interface SourceConfig {
  /** Max items accepted per poll cycle (1..50). */
  maxItemsPerPoll: number;
  /** Fetch full article HTML for newly discovered links when feed/list only has excerpts. */
  fetchFullArticle: boolean;
  /** Max new items enriched with full-article fetches per poll (0..10). */
  maxFullArticleFetches: number;
  /** Non-secret custom headers (e.g., Accept-Language). */
  headers: Record<string, string>;
  /** Optional regex applied to discovered URLs (useful for sitemaps & HTML lists). */
  linkPattern: string | null;

  // --- JSON API specific ---
  apiMethod: 'GET' | 'POST';
  apiBody: string | null;
  itemsPath: string | null;
  idPath: string | null;
  titlePath: string | null;
  urlPath: string | null;
  bodyPath: string | null;
  summaryPath: string | null;
  authorPath: string | null;
  datePath: string | null;
  imagePath: string | null;
  videoPath: string | null;
  tagsPath: string | null;

  // --- HTML specific ---
  itemSelector: string | null;
  titleSelector: string | null;
  linkSelector: string | null;
  contentSelector: string | null;
  imageSelector: string | null;
  dateSelector: string | null;

  // --- Sitemap specific ---
  maxSubSitemaps: number;
}

export const DEFAULT_SOURCE_CONFIG: SourceConfig = {
  maxItemsPerPoll: 15,
  fetchFullArticle: false,
  maxFullArticleFetches: 5,
  headers: {},
  linkPattern: null,
  apiMethod: 'GET',
  apiBody: null,
  itemsPath: null,
  idPath: null,
  titlePath: null,
  urlPath: null,
  bodyPath: null,
  summaryPath: null,
  authorPath: null,
  datePath: null,
  imagePath: null,
  videoPath: null,
  tagsPath: null,
  itemSelector: null,
  titleSelector: null,
  linkSelector: null,
  contentSelector: null,
  imageSelector: null,
  dateSelector: null,
  maxSubSitemaps: 3,
};

function cleanStr(val: unknown, maxLen = 200): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

function cleanHeaders(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 10) break;
    if (typeof v !== 'string') continue;
    const key = k.trim();
    const val = v.replace(/[\r\n]+/g, ' ').trim();
    if (!key || !/^[A-Za-z0-9-]+$/.test(key) || !val) continue;
    // Do not allow smuggling Authorization/Cookie into unencrypted config.headers
    const lower = key.toLowerCase();
    if (lower === 'authorization' || lower === 'cookie' || lower === 'host') continue;
    out[key] = val.slice(0, 300);
    count++;
  }
  return out;
}

export function normalizeSourceConfig(raw: unknown): SourceConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const num = (v: unknown, def: number, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : def;

  return {
    maxItemsPerPoll: num(obj.maxItemsPerPoll, DEFAULT_SOURCE_CONFIG.maxItemsPerPoll, 1, 50),
    fetchFullArticle:
      typeof obj.fetchFullArticle === 'boolean'
        ? obj.fetchFullArticle
        : DEFAULT_SOURCE_CONFIG.fetchFullArticle,
    maxFullArticleFetches: num(
      obj.maxFullArticleFetches,
      DEFAULT_SOURCE_CONFIG.maxFullArticleFetches,
      0,
      10,
    ),
    headers: cleanHeaders(obj.headers),
    linkPattern: cleanStr(obj.linkPattern, 200),
    apiMethod: obj.apiMethod === 'POST' ? 'POST' : 'GET',
    apiBody: cleanStr(obj.apiBody, 4000),
    itemsPath: cleanStr(obj.itemsPath, 150),
    idPath: cleanStr(obj.idPath, 100),
    titlePath: cleanStr(obj.titlePath, 100),
    urlPath: cleanStr(obj.urlPath, 100),
    bodyPath: cleanStr(obj.bodyPath, 100),
    summaryPath: cleanStr(obj.summaryPath, 100),
    authorPath: cleanStr(obj.authorPath, 100),
    datePath: cleanStr(obj.datePath, 100),
    imagePath: cleanStr(obj.imagePath, 100),
    videoPath: cleanStr(obj.videoPath, 100),
    tagsPath: cleanStr(obj.tagsPath, 100),
    itemSelector: cleanStr(obj.itemSelector, 150),
    titleSelector: cleanStr(obj.titleSelector, 150),
    linkSelector: cleanStr(obj.linkSelector, 150),
    contentSelector: cleanStr(obj.contentSelector, 150),
    imageSelector: cleanStr(obj.imageSelector, 150),
    dateSelector: cleanStr(obj.dateSelector, 150),
    maxSubSitemaps: num(obj.maxSubSitemaps, DEFAULT_SOURCE_CONFIG.maxSubSitemaps, 1, 10),
  };
}

export interface MediaAttachment {
  type: 'image' | 'video';
  url: string;
  alt?: string;
}

export interface ExtractedItem {
  externalId: string | null;
  url: string | null;
  title: string;
  bodyText: string;
  summary: string | null;
  author: string | null;
  publishedAt: number | null;
  media: MediaAttachment[];
  tags: string[];
}
