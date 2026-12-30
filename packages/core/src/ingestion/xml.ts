import {
  decodeEntities,
  extractMediaFromHtml,
  htmlToPlainText,
  isUsableMediaUrl,
  parseAttributes,
  parseDateToUnix,
} from './html.js';
import type { ExtractedItem, MediaAttachment } from './types.js';
import { resolveHttpUrl } from './url-guard.js';

/** Strip CDATA wrapper if present and decode XML entities cleanly. */
function unwrapXmlValue(raw: string): string {
  const trimmed = raw.trim();
  const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(trimmed);
  if (cdata) return cdata[1]!.trim();
  // Handle mixed CDATA segments
  if (trimmed.includes('<![CDATA[')) {
    return trimmed.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_m, inner: string) => inner).trim();
  }
  return decodeEntities(trimmed);
}

/** Find all blocks matching an XML tag name (optional namespace prefix). */
function matchBlocks(
  xml: string,
  tagPattern: string,
): { attrs: Record<string, string>; body: string }[] {
  const out: { attrs: Record<string, string>; body: string }[] = [];
  const re = new RegExp(`<(${tagPattern})(?=[\\s/>])([^>]*)>([\\s\\S]*?)<\\/\\1>`, 'gi');
  for (const m of xml.matchAll(re)) {
    out.push({
      attrs: parseAttributes(m[2] ?? ''),
      body: m[3] ?? '',
    });
  }
  return out;
}

function firstTagText(xml: string, tagNames: string[]): string | null {
  for (const name of tagNames) {
    const re = new RegExp(`<${name}(?=[\\s>])[^>]*>([\\s\\S]*?)<\\/${name}>`, 'i');
    const m = re.exec(xml);
    if (m) {
      const val = unwrapXmlValue(m[1]!);
      if (val) return val;
    }
  }
  return null;
}

function allTagTexts(xml: string, tagName: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${tagName}(?=[\\s>])([^>]*)>([\\s\\S]*?)<\\/${tagName}>`, 'gi');
  for (const m of xml.matchAll(re)) {
    const val = unwrapXmlValue(m[2]!);
    if (val) out.push(val);
  }
  return out;
}

/**
 * Parse RSS 2.0, RSS 1.0 (RDF), or Atom 1.0 feeds into normalized ExtractedItems.
 * Pure JS, zero DOM/Node dependencies, immune to XXE / external entities.
 */
export function parseFeed(xml: string, baseUrl: string, maxItems = 50): ExtractedItem[] {
  const cleaned = xml.replace(/<!--[\s\S]*?-->/g, '');
  const isAtom = /<feed\b[^>]*>/i.test(cleaned) && /<entry\b/i.test(cleaned);
  return isAtom
    ? parseAtomEntries(cleaned, baseUrl, maxItems)
    : parseRssItems(cleaned, baseUrl, maxItems);
}

function parseRssItems(xml: string, baseUrl: string, maxItems: number): ExtractedItem[] {
  const blocks = matchBlocks(xml, 'item');
  const items: ExtractedItem[] = [];

  for (const block of blocks) {
    if (items.length >= maxItems) break;
    const raw = block.body;
    const titleRaw = firstTagText(raw, ['title']);
    const title = titleRaw ? htmlToPlainText(titleRaw, 300) : '';
    const linkRaw = firstTagText(raw, ['link']) ?? extractAtomLinkHref(raw);
    const url = linkRaw ? resolveHttpUrl(baseUrl, linkRaw) : null;
    const externalId = firstTagText(raw, ['guid', 'id']);

    const fullHtml = firstTagText(raw, ['content:encoded', 'content']) ?? '';
    const descHtml = firstTagText(raw, ['description', 'summary']) ?? '';
    const primaryHtml = fullHtml.length >= descHtml.length ? fullHtml : descHtml;
    const bodyText = htmlToPlainText(primaryHtml);
    const summary = descHtml ? htmlToPlainText(descHtml, 1000) : bodyText.slice(0, 500) || null;
    const author = firstTagText(raw, ['dc:creator', 'author', 'creator']);
    const pubRaw = firstTagText(raw, ['pubDate', 'dc:date', 'published', 'updated']);
    const publishedAt = parseDateToUnix(pubRaw);

    const combinedHtml =
      fullHtml && descHtml && fullHtml !== descHtml ? `${fullHtml}\n${descHtml}` : primaryHtml;
    const media = extractFeedMedia(raw, combinedHtml, baseUrl);
    const tags = allTagTexts(raw, 'category')
      .map((t) => htmlToPlainText(t, 60))
      .filter(Boolean)
      .slice(0, 15);

    if (!title && !url && !bodyText) continue;
    items.push({
      externalId,
      url,
      title: title || url || 'Untitled',
      bodyText,
      summary,
      author: author ? htmlToPlainText(author, 120) : null,
      publishedAt,
      media,
      tags,
    });
  }

  return items;
}

function parseAtomEntries(xml: string, baseUrl: string, maxItems: number): ExtractedItem[] {
  const blocks = matchBlocks(xml, 'entry');
  const items: ExtractedItem[] = [];

  for (const block of blocks) {
    if (items.length >= maxItems) break;
    const raw = block.body;
    const titleRaw = firstTagText(raw, ['title']);
    const title = titleRaw ? htmlToPlainText(titleRaw, 300) : '';
    const linkHref = extractAtomLinkHref(raw);
    const url = linkHref ? resolveHttpUrl(baseUrl, linkHref) : null;
    const externalId = firstTagText(raw, ['id']);

    const contentRaw = firstTagText(raw, ['content']) ?? '';
    const summaryRaw = firstTagText(raw, ['summary']) ?? '';
    const primary = contentRaw.length >= summaryRaw.length ? contentRaw : summaryRaw;
    const bodyText = htmlToPlainText(primary);
    const summary = summaryRaw ? htmlToPlainText(summaryRaw, 1000) : bodyText.slice(0, 500) || null;

    const authorBlock = matchBlocks(raw, 'author')[0];
    const author = authorBlock
      ? firstTagText(authorBlock.body, ['name'])
      : firstTagText(raw, ['dc:creator']);

    const pubRaw = firstTagText(raw, ['published', 'updated']);
    const publishedAt = parseDateToUnix(pubRaw);
    const combinedHtml =
      contentRaw && summaryRaw && contentRaw !== summaryRaw
        ? `${contentRaw}\n${summaryRaw}`
        : primary;
    const media = extractFeedMedia(raw, combinedHtml, baseUrl);

    const tags: string[] = [];
    for (const m of raw.matchAll(/<category\b([^>]*)\/?>/gi)) {
      const attrs = parseAttributes(m[1] ?? '');
      const label = attrs.label || attrs.term;
      if (label && tags.length < 15) tags.push(label);
    }

    if (!title && !url && !bodyText) continue;
    items.push({
      externalId,
      url,
      title: title || url || 'Untitled',
      bodyText,
      summary,
      author: author ? htmlToPlainText(author, 120) : null,
      publishedAt,
      media,
      tags,
    });
  }

  return items;
}

function extractAtomLinkHref(xml: string): string | null {
  let fallback: string | null = null;
  for (const m of xml.matchAll(/<(?:atom:)?link\b([^>]*)\/?>/gi)) {
    const attrs = parseAttributes(m[1] ?? '');
    if (!attrs.href) continue;
    const rel = (attrs.rel ?? 'alternate').toLowerCase();
    if (rel === 'alternate') return attrs.href;
    if (rel !== 'enclosure' && rel !== 'self' && !fallback) fallback = attrs.href;
  }
  return fallback;
}

function extractFeedMedia(itemXml: string, htmlBody: string, baseUrl: string): MediaAttachment[] {
  const out: MediaAttachment[] = [];
  const seen = new Set<string>();

  const push = (type: 'image' | 'video', rawUrl: string | undefined, allowNonExtVideo = false) => {
    if (!rawUrl || out.length >= 10) return;
    const resolved = resolveHttpUrl(baseUrl, rawUrl);
    if (!resolved || seen.has(resolved)) return;
    if (!isUsableMediaUrl(resolved, type, { allowNonExtVideo })) return;
    seen.add(resolved);
    out.push({ type, url: resolved });
  };

  // <enclosure url="..." type="image/jpeg|video/mp4" />
  for (const m of itemXml.matchAll(/<enclosure\b([^>]*)\/?>/gi)) {
    const attrs = parseAttributes(m[1] ?? '');
    const mime = (attrs.type ?? '').toLowerCase();
    if (mime.startsWith('video/')) push('video', attrs.url, true);
    else if (
      mime.startsWith('image/') ||
      /\.(?:jpe?g|png|webp|gif)(?:\?|$)/i.test(attrs.url ?? '')
    ) {
      push('image', attrs.url);
    }
  }

  // <media:content url="..." medium="image|video" type="..." />
  for (const m of itemXml.matchAll(/<media:content\b([^>]*)\/?>/gi)) {
    const attrs = parseAttributes(m[1] ?? '');
    const medium = (attrs.medium ?? '').toLowerCase();
    const mime = (attrs.type ?? '').toLowerCase();
    if (medium === 'video' || mime.startsWith('video/')) push('video', attrs.url, true);
    else if (
      medium === 'image' ||
      mime.startsWith('image/') ||
      (!medium && !mime) ||
      /\.(?:jpe?g|png|webp|gif)(?:\?|$)/i.test(attrs.url ?? '')
    ) {
      push('image', attrs.url);
    }
  }

  // <media:thumbnail url="..." /> & <itunes:image href="..." /> & <image><url>...</url></image>
  for (const m of itemXml.matchAll(/<media:thumbnail\b([^>]*)\/?>/gi)) {
    const attrs = parseAttributes(m[1] ?? '');
    push('image', attrs.url || attrs.src);
  }
  for (const m of itemXml.matchAll(/<itunes:image\b([^>]*)\/?>/gi)) {
    const attrs = parseAttributes(m[1] ?? '');
    push('image', attrs.href || attrs.url);
  }
  const imgUrlTag = firstTagText(itemXml, ['image']);
  if (imgUrlTag) {
    const nested = firstTagText(imgUrlTag, ['url']) ?? imgUrlTag;
    if (/^https?:\/\//i.test(nested)) push('image', nested);
  }

  // Atom <link rel="enclosure" href="..." type="..." />
  for (const m of itemXml.matchAll(/<link\b([^>]*)\/?>/gi)) {
    const attrs = parseAttributes(m[1] ?? '');
    if ((attrs.rel ?? '').toLowerCase() !== 'enclosure') continue;
    const mime = (attrs.type ?? '').toLowerCase();
    if (mime.startsWith('video/')) push('video', attrs.href, true);
    else if (mime.startsWith('image/')) push('image', attrs.href);
  }

  // Embedded images/videos inside HTML description/content
  for (const embedded of extractMediaFromHtml(htmlBody, baseUrl, 6)) {
    push(embedded.type, embedded.url);
  }

  return out;
}

// ---------------------------------------------------------------------------
// XML Sitemap & Sitemap Index Parser
// ---------------------------------------------------------------------------

export interface SitemapUrlEntry {
  url: string;
  title: string | null;
  lastMod: number | null;
  images: string[];
}

export interface ParsedSitemap {
  kind: 'index' | 'urlset';
  subSitemaps: string[];
  entries: SitemapUrlEntry[];
}

export function parseSitemap(xml: string, baseUrl: string, maxEntries = 200): ParsedSitemap {
  const cleaned = xml.replace(/<!--[\s\S]*?-->/g, '');

  if (/<sitemapindex\b/i.test(cleaned)) {
    const blocks = matchBlocks(cleaned, 'sitemap');
    const subSitemaps: string[] = [];
    for (const b of blocks) {
      const loc = firstTagText(b.body, ['loc']);
      const resolved = loc ? resolveHttpUrl(baseUrl, loc) : null;
      if (resolved) subSitemaps.push(resolved);
      if (subSitemaps.length >= maxEntries) break;
    }
    return { kind: 'index', subSitemaps, entries: [] };
  }

  const blocks = matchBlocks(cleaned, 'url');
  const entries: SitemapUrlEntry[] = [];
  for (const b of blocks) {
    if (entries.length >= maxEntries) break;
    const loc = firstTagText(b.body, ['loc']);
    const resolved = loc ? resolveHttpUrl(baseUrl, loc) : null;
    if (!resolved) continue;
    const lastMod = parseDateToUnix(firstTagText(b.body, ['lastmod', 'news:publication_date']));
    const title = firstTagText(b.body, ['news:title', 'image:title']);
    const images: string[] = [];
    for (const imgLoc of allTagTexts(b.body, 'image:loc')) {
      const u = resolveHttpUrl(baseUrl, imgLoc);
      if (u && images.length < 5) images.push(u);
    }
    entries.push({ url: resolved, title, lastMod, images });
  }

  // Prefer newest entries first when lastMod timestamps exist
  entries.sort((a, b) => (b.lastMod ?? 0) - (a.lastMod ?? 0));
  return { kind: 'urlset', subSitemaps: [], entries };
}

/** Derive a clean human-readable fallback title from a URL slug (for sitemaps without news:title). */
export function titleFromUrlSlug(url: string): string {
  const noQuery = url.split('?')[0]!.split('#')[0]!.replace(/\/+$/, '');
  const seg = noQuery.slice(noQuery.lastIndexOf('/') + 1);
  if (!seg) return url;
  const decoded = safeDecodeUri(seg)
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  return decoded.length >= 3 ? decoded : url;
}

function safeDecodeUri(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
