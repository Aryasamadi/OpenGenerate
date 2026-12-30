import type { ExtractedItem, MediaAttachment, SourceConfig } from './types.js';
import { resolveHttpUrl } from './url-guard.js';

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  copy: '©',
  reg: '®',
  trade: '™',
  zwnj: '\u200c',
  zwj: '\u200d',
};

/** Decode HTML/XML entities safely (immune to XXE / external entity expansion). */
export function decodeEntities(input: string): string {
  if (!input.includes('&')) return input;
  return input.replace(
    /&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[A-Za-z][A-Za-z0-9]{1,12});/g,
    (full, ent: string) => {
      if (ent.startsWith('#x') || ent.startsWith('#X')) {
        const code = Number.parseInt(ent.slice(2), 16);
        return isValidUnicode(code) ? String.fromCodePoint(code) : full;
      }
      if (ent.startsWith('#')) {
        const code = Number.parseInt(ent.slice(1), 10);
        return isValidUnicode(code) ? String.fromCodePoint(code) : full;
      }
      return NAMED_ENTITIES[ent.toLowerCase()] ?? full;
    },
  );
}

function isValidUnicode(code: number): boolean {
  return (
    Number.isInteger(code) &&
    code >= 0x09 &&
    code <= 0x10ffff &&
    !(code >= 0xd800 && code <= 0xdfff)
  );
}

/** Convert an HTML fragment into clean, readable plaintext preserving paragraph structure. */
export function htmlToPlainText(html: string, maxLength = 50_000): string {
  if (!html) return '';
  let text = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(
      /<(script|style|noscript|template|svg|iframe|canvas|form)\b[^>]*>[\s\S]*?<\/\1>/gi,
      ' ',
    )
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|article|section|h[1-6]|li|tr|blockquote|pre|figcaption)>/gi, '\n\n')
    .replace(/<li\b[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, ' ');
  text = decodeEntities(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.length > maxLength ? text.slice(0, maxLength).trim() : text;
}

/** Parse HTML attributes from an opening tag's attribute string (case-insensitive keys). */
export function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const regex = /([A-Za-z_:][A-Za-z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const m of attrText.matchAll(regex)) {
    const key = m[1]!.toLowerCase();
    const rawVal = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[key] = decodeEntities(rawVal).trim();
  }
  return attrs;
}

const JUNK_IMAGE_PATH_RE =
  /(?:\/(?:pixel|spacer|blank|1x1|favicon|apple-touch-icon|gravatar|avatar|emoji|smiley|sprite|badge|placeholder|no[-_]?image|default[-_]?thumb|share[-_]?icon|social[-_]?icon|site[-_]?logo|header[-_]?logo|footer[-_]?logo)(?:[./_-]|$)|\/logo(?:[-_][a-z0-9]+)?\.(?:png|jpe?g|webp|gif)(?:\?|$)|\/wp-includes\/images\/|s\.w\.org\/images\/core\/emoji\/)/i;

const UNSUPPORTED_IMAGE_EXT_RE = /\.(?:svg|ico|cur|bmp|tiff?)(?:\?|$)/i;
const DIRECT_VIDEO_URL_RE = /\.(?:mp4|mov|m4v|webm)(?:\?|$)/i;
const TINY_DIM_QUERY_RE = /(?:^|[?&])(?:w|width|h|height|size|s)=(?:[1-9]|[1-8]\d)(?:&|$)/i;

/**
 * Filter out non-editorial / Telegram-incompatible media URLs (SVGs, favicons, logos,
 * avatars, emojis, tracking pixels, placeholders, tiny thumbnails, or non-direct video pages).
 */
export function isUsableMediaUrl(
  url: string,
  type: 'image' | 'video',
  opts?: { allowNonExtVideo?: boolean; alt?: string },
): boolean {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  if (type === 'image') {
    if (UNSUPPORTED_IMAGE_EXT_RE.test(url)) return false;
    if (JUNK_IMAGE_PATH_RE.test(url)) return false;
    if (TINY_DIM_QUERY_RE.test(url)) return false;
    if (opts?.alt && /^(?:logo|icon|avatar|favicon|spacer|pixel)$/i.test(opts.alt.trim())) {
      return false;
    }
    return true;
  }
  // Telegram sendVideo requires a direct video file (mp4/mov/m4v/webm), not an HTML watch page.
  if (DIRECT_VIDEO_URL_RE.test(url)) return true;
  if (opts?.allowNonExtVideo && !/\.(?:html?|php|aspx?|jsp)(?:\?|$)/i.test(url)) {
    return !/(?:youtube\.com\/watch|youtu\.be\/|vimeo\.com\/\d+|aparat\.com\/v\/)/i.test(url);
  }
  return false;
}

/** Extract resolved `<img>` and `<video>` media URLs from an HTML fragment. */
export function extractMediaFromHtml(html: string, baseUrl: string, limit = 10): MediaAttachment[] {
  const out: MediaAttachment[] = [];
  const seen = new Set<string>();

  const push = (
    type: 'image' | 'video',
    rawUrl: string | undefined,
    alt?: string,
    allowNonExtVideo = false,
  ) => {
    if (!rawUrl || out.length >= limit) return;
    const resolved = resolveHttpUrl(baseUrl, rawUrl);
    if (!resolved || seen.has(resolved)) return;
    if (!isUsableMediaUrl(resolved, type, { alt, allowNonExtVideo })) return;
    seen.add(resolved);
    out.push(alt ? { type, url: resolved, alt } : { type, url: resolved });
  };

  const pickFromSrcset = (raw: string | undefined): string | undefined => {
    if (!raw) return undefined;
    let bestUrl: string | undefined;
    let bestScore = -1;
    for (const part of raw.split(',')) {
      const tokens = part.trim().split(/\s+/);
      const u = tokens[0];
      if (!u || u.startsWith('data:')) continue;
      const desc = tokens[1] ?? '';
      const wMatch = /^(\d+)w$/i.exec(desc);
      const xMatch = /^(\d+(?:\.\d+)?)x$/i.exec(desc);
      const score = wMatch ? Number(wMatch[1]) : xMatch ? Number(xMatch[1]) * 400 : 1;
      if (score >= bestScore) {
        bestScore = score;
        bestUrl = u;
      }
    }
    return bestUrl;
  };

  for (const m of html.matchAll(/<video\b([^>]*)>([\s\S]*?)<\/video>/gi)) {
    const attrs = parseAttributes(m[1] ?? '');
    if (attrs.src) push('video', attrs.src, undefined, true);
    for (const sm of (m[2] ?? '').matchAll(/<source\b([^>]*)>/gi)) {
      const sAttrs = parseAttributes(sm[1] ?? '');
      const isVidMime = (sAttrs.type ?? '').toLowerCase().startsWith('video/');
      if (sAttrs.src) push('video', sAttrs.src, undefined, isVidMime);
    }
    if (attrs.poster) push('image', attrs.poster);
  }

  for (const m of html.matchAll(/<picture\b[^>]*>([\s\S]*?)<\/picture>/gi)) {
    for (const sm of (m[1] ?? '').matchAll(/<source\b([^>]*)>/gi)) {
      const sAttrs = parseAttributes(sm[1] ?? '');
      const src = pickFromSrcset(sAttrs['data-srcset'] || sAttrs.srcset);
      if (src) push('image', src);
    }
  }

  for (const m of html.matchAll(/<img\b([^>]*)>/gi)) {
    const attrs = parseAttributes(m[1] ?? '');
    const w = attrs.width ? Number.parseInt(attrs.width, 10) : Number.NaN;
    const h = attrs.height ? Number.parseInt(attrs.height, 10) : Number.NaN;
    if ((Number.isFinite(w) && w > 0 && w < 100) || (Number.isFinite(h) && h > 0 && h < 100)) {
      continue;
    }
    const src =
      pickFromSrcset(attrs['data-srcset']) ||
      pickFromSrcset(attrs.srcset) ||
      attrs['data-src'] ||
      attrs['data-original'] ||
      attrs['data-lazy-src'] ||
      attrs.src;
    push('image', src, attrs.alt || undefined);
  }

  return out;
}

// ---------------------------------------------------------------------------
// Minimal Zero-Dependency CSS-Subset Selector Matcher for Configurable HTML
// ---------------------------------------------------------------------------

interface ParsedSimpleSelector {
  tag: string | null;
  id: string | null;
  classes: string[];
  attr: { name: string; value: string | null } | null;
}

interface HtmlElementMatch {
  tag: string;
  attrs: Record<string, string>;
  innerHtml: string;
  outerHtml: string;
}

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

function parseSimpleSelector(raw: string): ParsedSimpleSelector | null {
  const s = raw.trim();
  if (!s) return null;
  let rest = s;
  let attr: { name: string; value: string | null } | null = null;
  const attrMatch = /\[([A-Za-z0-9_:-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/.exec(rest);
  if (attrMatch) {
    attr = {
      name: attrMatch[1]!.toLowerCase(),
      value: attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? null,
    };
    rest = `${rest.slice(0, attrMatch.index)}${rest.slice(attrMatch.index + attrMatch[0].length)}`;
  }

  let id: string | null = null;
  const idMatch = /#([A-Za-z0-9_-]+)/.exec(rest);
  if (idMatch) {
    id = idMatch[1]!;
    rest = `${rest.slice(0, idMatch.index)}${rest.slice(idMatch.index + idMatch[0].length)}`;
  }

  const classes: string[] = [];
  rest = rest.replace(/\.([A-Za-z0-9_-]+)/g, (_m, cls: string) => {
    classes.push(cls);
    return '';
  });

  const tag = rest.trim().toLowerCase() || null;
  if (tag && tag !== '*' && !/^[a-z][a-z0-9-]*$/.test(tag)) return null;
  return { tag: tag === '*' ? null : tag, id, classes, attr };
}

function matchesSimple(
  tag: string,
  attrs: Record<string, string>,
  sel: ParsedSimpleSelector,
): boolean {
  if (sel.tag && tag !== sel.tag) return false;
  if (sel.id && attrs.id !== sel.id) return false;
  if (sel.classes.length > 0) {
    const clsList = (attrs.class ?? '').split(/\s+/).filter(Boolean);
    for (const c of sel.classes) {
      if (!clsList.includes(c)) return false;
    }
  }
  if (sel.attr) {
    const actual = attrs[sel.attr.name];
    if (actual === undefined) return false;
    if (sel.attr.value !== null && actual !== sel.attr.value) return false;
  }
  return true;
}

/** Find elements matching a simple selector with proper balanced-tag nesting. */
function findBySimpleSelector(
  html: string,
  sel: ParsedSimpleSelector,
  maxResults = 60,
): HtmlElementMatch[] {
  const results: HtmlElementMatch[] = [];
  const openTagPattern = sel.tag
    ? new RegExp(`<(${sel.tag})(?=[\\s/>])([^>]*)>`, 'gi')
    : /<([A-Za-z][A-Za-z0-9-]*)(?=[\s/>])([^>]*)>/g;

  for (let m = openTagPattern.exec(html); m !== null; m = openTagPattern.exec(html)) {
    const tag = m[1]!.toLowerCase();
    const rawAttrs = m[2] ?? '';
    const attrs = parseAttributes(rawAttrs);
    if (!matchesSimple(tag, attrs, sel)) continue;

    const startIdx = m.index;
    const afterOpen = startIdx + m[0].length;
    const selfClosing = rawAttrs.trimEnd().endsWith('/') || VOID_TAGS.has(tag);

    if (selfClosing) {
      results.push({ tag, attrs, innerHtml: '', outerHtml: m[0] });
    } else {
      const closePos = findBalancedClose(html, tag, afterOpen);
      if (closePos) {
        results.push({
          tag,
          attrs,
          innerHtml: html.slice(afterOpen, closePos.innerEnd),
          outerHtml: html.slice(startIdx, closePos.outerEnd),
        });
        // Skip past matched subtree to avoid duplicate nested captures at same level
        openTagPattern.lastIndex = closePos.outerEnd;
      }
    }
    if (results.length >= maxResults) break;
  }
  return results;
}

function findBalancedClose(
  html: string,
  tag: string,
  fromIdx: number,
): { innerEnd: number; outerEnd: number } | null {
  const tagRe = new RegExp(`<(\\/?)${tag}(?=[\\s/>])([^>]*)>`, 'gi');
  tagRe.lastIndex = fromIdx;
  let depth = 1;
  for (let m = tagRe.exec(html); m !== null; m = tagRe.exec(html)) {
    const isClose = m[1] === '/';
    const selfClose = !isClose && (m[2] ?? '').trimEnd().endsWith('/');
    if (selfClose) continue;
    depth += isClose ? -1 : 1;
    if (depth === 0) {
      return { innerEnd: m.index, outerEnd: m.index + m[0].length };
    }
  }
  return null;
}

/**
 * Query HTML using comma-separated CSS-subset selectors (supports tag, #id, .class,
 * [attr=val], and space-separated descendant combinators, e.g. `article.post h2 a`).
 */
export function querySelectorAll(
  html: string,
  selectorList: string,
  maxResults = 60,
): HtmlElementMatch[] {
  const variants = selectorList
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  for (const variant of variants) {
    const chain = variant.split(/\s+/).filter(Boolean);
    if (chain.length === 0) continue;

    let scopes = [html];
    let matches: HtmlElementMatch[] = [];
    let valid = true;

    for (let i = 0; i < chain.length; i++) {
      const parsed = parseSimpleSelector(chain[i]!);
      if (!parsed) {
        valid = false;
        break;
      }
      const nextMatches: HtmlElementMatch[] = [];
      for (const scope of scopes) {
        const found = findBySimpleSelector(scope, parsed, maxResults - nextMatches.length);
        nextMatches.push(...found);
        if (nextMatches.length >= maxResults) break;
      }
      matches = nextMatches;
      scopes = nextMatches.map((el) => el.innerHtml);
      if (matches.length === 0) break;
    }

    if (valid && matches.length > 0) return matches;
  }
  return [];
}

// ---------------------------------------------------------------------------
// Date Parsing (ISO 8601 + RFC 2822)
// ---------------------------------------------------------------------------

export function parseDateToUnix(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    // Handle milliseconds vs seconds
    if (raw > 1e12) return Math.floor(raw / 1000);
    if (raw > 1e8) return Math.floor(raw);
    return null;
  }
  const s = String(raw).trim();
  if (!s) return null;
  if (/^\d{10,13}$/.test(s)) {
    const n = Number(s);
    return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
  }
  const ms = Date.parse(s);
  if (Number.isFinite(ms)) return Math.floor(ms / 1000);
  return null;
}

// ---------------------------------------------------------------------------
// Single Article Metadata & Body Extraction (OG, Twitter, JSON-LD, <article>)
// ---------------------------------------------------------------------------

interface PageMetadata {
  title: string | null;
  description: string | null;
  canonicalUrl: string | null;
  author: string | null;
  publishedAt: number | null;
  media: MediaAttachment[];
  tags: string[];
  jsonLdBody: string | null;
}

function extractPageMetadata(html: string, baseUrl: string): PageMetadata {
  const metas = new Map<string, string>();
  const tags: string[] = [];
  const media: MediaAttachment[] = [];
  const seenMedia = new Set<string>();

  const addMedia = (type: 'image' | 'video', raw: string | undefined) => {
    if (!raw) return;
    const resolved = resolveHttpUrl(baseUrl, raw);
    if (!resolved || seenMedia.has(resolved)) return;
    if (!isUsableMediaUrl(resolved, type)) return;
    seenMedia.add(resolved);
    media.push({ type, url: resolved });
  };

  for (const m of html.matchAll(/<meta\b([^>]*)>/gi)) {
    const attrs = parseAttributes(m[1] ?? '');
    const key = (attrs.property || attrs.name || attrs.itemprop || '').toLowerCase();
    const content = attrs.content;
    if (!key || !content) continue;
    if (key === 'article:tag') {
      tags.push(content);
    } else if (
      key === 'og:image' ||
      key === 'og:image:url' ||
      key === 'og:image:secure_url' ||
      key === 'twitter:image' ||
      key === 'twitter:image:src'
    ) {
      addMedia('image', content);
    } else if (
      key === 'og:video' ||
      key === 'og:video:url' ||
      key === 'og:video:secure_url' ||
      key === 'twitter:player:stream'
    ) {
      addMedia('video', content);
    } else if (!metas.has(key)) {
      metas.set(key, content);
    }
  }

  let canonicalUrl: string | null = null;
  for (const m of html.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = parseAttributes(m[1] ?? '');
    if ((attrs.rel ?? '').toLowerCase() === 'canonical' && attrs.href) {
      canonicalUrl = resolveHttpUrl(baseUrl, attrs.href);
      break;
    }
  }

  // Extract JSON-LD Article/NewsArticle metadata when available
  let ldTitle: string | null = null;
  let ldDesc: string | null = null;
  let ldAuthor: string | null = null;
  let ldDate: number | null = null;
  let ldBody: string | null = null;
  const collectJsonLdImage = (val: unknown) => {
    if (typeof val === 'string') {
      addMedia('image', val);
    } else if (Array.isArray(val)) {
      for (const entry of val) collectJsonLdImage(entry);
    } else if (val && typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      if (typeof obj.url === 'string') addMedia('image', obj.url);
      else if (typeof obj.contentUrl === 'string') addMedia('image', obj.contentUrl);
    }
  };
  const collectJsonLdVideo = (val: unknown) => {
    if (typeof val === 'string') {
      addMedia('video', val);
    } else if (Array.isArray(val)) {
      for (const entry of val) collectJsonLdVideo(entry);
    } else if (val && typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      if (typeof obj.contentUrl === 'string') addMedia('video', obj.contentUrl);
      else if (typeof obj.url === 'string') addMedia('video', obj.url);
    }
  };
  for (const m of html.matchAll(
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    try {
      const parsed = JSON.parse((m[1] ?? '').trim()) as unknown;
      const nodes = flattenJsonLd(parsed);
      for (const node of nodes) {
        const typeStr = String(node['@type'] ?? '').toLowerCase();
        if (typeStr.includes('video')) {
          collectJsonLdVideo(node);
        }
        if (
          !typeStr.includes('article') &&
          !typeStr.includes('posting') &&
          !typeStr.includes('news')
        ) {
          continue;
        }
        if (!ldTitle && typeof node.headline === 'string') ldTitle = decodeEntities(node.headline);
        if (!ldDesc && typeof node.description === 'string')
          ldDesc = decodeEntities(node.description);
        if (!ldBody && typeof node.articleBody === 'string')
          ldBody = decodeEntities(node.articleBody);
        if (!ldDate && typeof node.datePublished === 'string')
          ldDate = parseDateToUnix(node.datePublished);
        if (!ldAuthor) {
          if (typeof node.author === 'string') ldAuthor = node.author;
          else if (
            node.author &&
            typeof node.author === 'object' &&
            'name' in node.author &&
            typeof (node.author as { name: unknown }).name === 'string'
          ) {
            ldAuthor = (node.author as { name: string }).name;
          }
        }
        if (node.image) collectJsonLdImage(node.image);
        if (node.thumbnailUrl) collectJsonLdImage(node.thumbnailUrl);
        if (node.video) collectJsonLdVideo(node.video);
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title =
    metas.get('og:title') ??
    metas.get('twitter:title') ??
    ldTitle ??
    (titleTag ? htmlToPlainText(titleTag[1]!, 300) : null);
  const description =
    metas.get('og:description') ??
    metas.get('description') ??
    metas.get('twitter:description') ??
    ldDesc;
  const author = metas.get('author') ?? metas.get('article:author') ?? ldAuthor;
  const publishedAt =
    parseDateToUnix(metas.get('article:published_time')) ??
    parseDateToUnix(metas.get('pubdate')) ??
    parseDateToUnix(metas.get('date')) ??
    ldDate;

  return {
    title,
    description,
    canonicalUrl,
    author,
    publishedAt,
    media,
    tags,
    jsonLdBody: ldBody,
  };
}

function flattenJsonLd(data: unknown): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (Array.isArray(obj['@graph'])) {
      for (const g of obj['@graph']) visit(g);
    }
    out.push(obj);
  };
  visit(data);
  return out;
}

/** Extract a single full article from an HTML page (used for full-article enrichment and single-page HTML sources). */
export function extractArticleFromHtml(
  html: string,
  pageUrl: string,
  selectors?: {
    contentSelector?: string | null;
    titleSelector?: string | null;
    imageSelector?: string | null;
  },
): ExtractedItem {
  const meta = extractPageMetadata(html, pageUrl);

  let title = meta.title;
  if (selectors?.titleSelector) {
    const found = querySelectorAll(html, selectors.titleSelector, 1)[0];
    if (found) {
      const t = htmlToPlainText(found.innerHtml, 300);
      if (t) title = t;
    }
  }

  let bodyHtml = '';
  if (selectors?.contentSelector) {
    const blocks = querySelectorAll(html, selectors.contentSelector, 5);
    bodyHtml = blocks.map((b) => b.innerHtml).join('\n\n');
  } else {
    const article = querySelectorAll(html, 'article, main, [role=main]', 1)[0];
    if (article) {
      bodyHtml = article.innerHtml;
    } else {
      const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html);
      bodyHtml = bodyMatch ? bodyMatch[1]! : html;
    }
  }

  let bodyText = htmlToPlainText(bodyHtml);
  if (meta.jsonLdBody && meta.jsonLdBody.length > bodyText.length) {
    bodyText = meta.jsonLdBody;
  }

  const media: MediaAttachment[] = [...meta.media];
  const seen = new Set(media.map((m) => m.url));
  const addMedia = (list: MediaAttachment[]) => {
    for (const item of list) {
      if (media.length >= 10 || seen.has(item.url)) continue;
      seen.add(item.url);
      media.push(item);
    }
  };

  if (selectors?.imageSelector) {
    const imgs = querySelectorAll(html, selectors.imageSelector, 5);
    for (const img of imgs) {
      const src = img.attrs['data-src'] || img.attrs.src || img.attrs.content;
      const resolved = src ? resolveHttpUrl(pageUrl, src) : null;
      if (resolved && !seen.has(resolved)) {
        seen.add(resolved);
        media.unshift({ type: 'image', url: resolved });
      }
    }
  }
  addMedia(extractMediaFromHtml(bodyHtml, pageUrl, 8));

  return {
    externalId: null,
    url: meta.canonicalUrl ?? pageUrl,
    title: (title || pageUrl).slice(0, 300),
    bodyText,
    summary: meta.description ? meta.description.slice(0, 1000) : null,
    author: meta.author,
    publishedAt: meta.publishedAt,
    media,
    tags: meta.tags.slice(0, 15),
  };
}

/**
 * Extract multiple items from an HTML listing/index page using configured CSS-subset selectors,
 * or smart auto-detection (`<article>` elements -> fallback to single-page article).
 */
export function extractHtmlSource(
  html: string,
  pageUrl: string,
  config: SourceConfig,
): ExtractedItem[] {
  const linkRegex = compileSafeRegex(config.linkPattern);
  const items: ExtractedItem[] = [];
  const seenUrls = new Set<string>();

  const containers = config.itemSelector
    ? querySelectorAll(html, config.itemSelector, config.maxItemsPerPoll * 2)
    : querySelectorAll(html, 'article', config.maxItemsPerPoll * 2);

  for (const box of containers) {
    const titleEl = config.titleSelector
      ? querySelectorAll(box.innerHtml, config.titleSelector, 1)[0]
      : querySelectorAll(box.innerHtml, 'h1, h2, h3, h4, a', 1)[0];

    const linkEl = config.linkSelector
      ? querySelectorAll(box.innerHtml, config.linkSelector, 1)[0]
      : titleEl?.tag === 'a'
        ? titleEl
        : querySelectorAll(box.innerHtml, 'a', 1)[0];

    const href = linkEl?.attrs.href ?? (box.tag === 'a' ? box.attrs.href : undefined);
    const resolvedUrl = href ? resolveHttpUrl(pageUrl, href) : null;
    if (linkRegex && (!resolvedUrl || !linkRegex.test(resolvedUrl))) continue;
    if (resolvedUrl && seenUrls.has(resolvedUrl)) continue;

    const title = titleEl
      ? htmlToPlainText(titleEl.innerHtml, 300)
      : (htmlToPlainText(box.innerHtml, 160).split('\n')[0] ?? '');
    if (!title || title.length < 3) continue;

    const bodyEl = config.contentSelector
      ? querySelectorAll(box.innerHtml, config.contentSelector, 1)[0]
      : null;
    const bodyHtml = bodyEl ? bodyEl.innerHtml : box.innerHtml;
    const bodyText = htmlToPlainText(bodyHtml);

    let publishedAt: number | null = null;
    const dateEl = config.dateSelector
      ? querySelectorAll(box.innerHtml, config.dateSelector, 1)[0]
      : querySelectorAll(box.innerHtml, 'time', 1)[0];
    if (dateEl) {
      publishedAt = parseDateToUnix(dateEl.attrs.datetime || htmlToPlainText(dateEl.innerHtml, 64));
    }

    const media: MediaAttachment[] = [];
    if (config.imageSelector) {
      const img = querySelectorAll(box.innerHtml, config.imageSelector, 1)[0];
      const src = img?.attrs['data-src'] || img?.attrs.src;
      const u = src ? resolveHttpUrl(pageUrl, src) : null;
      if (u) media.push({ type: 'image', url: u });
    }
    if (media.length === 0) {
      media.push(...extractMediaFromHtml(box.innerHtml, pageUrl, 3));
    }

    if (resolvedUrl) seenUrls.add(resolvedUrl);
    items.push({
      externalId: null,
      url: resolvedUrl,
      title,
      bodyText,
      summary: bodyText.slice(0, 400) || null,
      author: null,
      publishedAt,
      media,
      tags: [],
    });
    if (items.length >= config.maxItemsPerPoll) break;
  }

  // Fallback: if no list containers matched, treat page as a single article
  if (items.length === 0 && !config.itemSelector) {
    const single = extractArticleFromHtml(html, pageUrl, {
      contentSelector: config.contentSelector,
      titleSelector: config.titleSelector,
      imageSelector: config.imageSelector,
    });
    if (single.title && (!linkRegex || (single.url && linkRegex.test(single.url)))) {
      items.push(single);
    }
  }

  return items;
}

export function compileSafeRegex(pattern: string | null): RegExp | null {
  if (!pattern) return null;
  try {
    return new RegExp(pattern, 'i');
  } catch {
    return null;
  }
}
