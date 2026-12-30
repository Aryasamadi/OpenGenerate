import {
  assertPublicHttpUrl,
  canonicalizeUrl,
  createApp,
  createConsoleLogger,
  extractArticleFromHtml,
  extractHtmlSource,
  type HttpFetch,
  type HttpResponseLike,
  isPrivateOrReservedIp,
  migrate,
  normalizeSourceConfig,
  parseFeed,
  parseJsonApi,
  parseSitemap,
  resolveHttpUrl,
  SecretBox,
  SourceRepository,
} from '@opengenerate/core';
import { describe, expect, it } from 'vitest';
import { SqliteDriver } from '../../node/src/drivers/sqlite.js';

function fakeClock(start = 1_750_000_000) {
  let t = start;
  return {
    now: () => t,
    advance: (sec: number) => {
      t += sec;
    },
  };
}

function makeResponse(
  body: string,
  opts?: { status?: number; url?: string; headers?: Record<string, string> },
): HttpResponseLike {
  const status = opts?.status ?? 200;
  const hdrs = new Map<string, string>();
  for (const [k, v] of Object.entries(opts?.headers ?? {})) {
    hdrs.set(k.toLowerCase(), v);
  }
  return {
    status,
    ok: status >= 200 && status < 300,
    url: opts?.url ?? 'https://news.example.com/',
    headers: { get: (n) => hdrs.get(n.toLowerCase()) ?? null },
    text: async () => body,
    json: async <T = unknown>() => JSON.parse(body) as T,
  };
}

const SAMPLE_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:media="http://search.yahoo.com/mrss/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>OpenGenerate Tech Feed</title>
    <item>
      <guid>post-101</guid>
      <title><![CDATA[AI Agents &amp; Open Source &#8212; 2026 Report]]></title>
      <link>https://news.example.com/posts/ai-agents/?utm_source=rss&amp;fbclid=abc#comments</link>
      <dc:creator>Sara Rahimi</dc:creator>
      <pubDate>Tue, 29 Dec 2026 10:30:00 GMT</pubDate>
      <category>AI</category>
      <category>OpenSource</category>
      <description>&lt;p&gt;Short excerpt about autonomous AI agents.&lt;/p&gt;</description>
      <content:encoded><![CDATA[<p>Autonomous open-source AI agents are transforming workflows across teams.</p><p>Portable TypeScript cores run everywhere.</p><img src="/images/agent-chart.png" alt="Chart" />]]></content:encoded>
      <enclosure url="https://cdn.example.com/hero.jpg" type="image/jpeg" />
      <media:content url="https://cdn.example.com/demo.mp4" medium="video" type="video/mp4" />
    </item>
    <item>
      <guid>post-102</guid>
      <title>گزارش فناوری فارسی</title>
      <link>/posts/persian-tech</link>
      <description>تحلیل کامل معماری سرویس‌های ابری و بدون سرور.</description>
    </item>
  </channel>
</rss>`;

const SAMPLE_ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Release Notes</title>
  <entry>
    <id>tag:example.com,2026:rel-42</id>
    <title>Release v4.2</title>
    <link rel="self" href="https://releases.example.com/atom/42"/>
    <link rel="alternate" href="https://releases.example.com/v4.2"/>
    <author><name>Core Team</name></author>
    <published>2026-12-28T12:00:00Z</published>
    <category term="release" label="Releases"/>
    <content type="html">&lt;p&gt;Added faster ingestion pipeline.&lt;/p&gt;</content>
  </entry>
</feed>`;

const SAMPLE_HTML_LIST = `<!doctype html>
<html>
<body>
  <section class="feed">
    <article class="news-card">
      <h2 class="headline"><a href="/articles/quantum-leap">Quantum Computing Milestone</a></h2>
      <time datetime="2026-12-29T08:00:00Z">Dec 29</time>
      <img class="cover" data-src="https://cdn.example.com/quantum.webp" />
      <div class="excerpt"><p>Researchers demonstrated stable logical qubits at scale.</p></div>
    </article>
    <article class="news-card">
      <h2 class="headline"><a href="/ads/sponsored-banner">Buy Widgets Now</a></h2>
      <div class="excerpt"><p>Sponsored promo.</p></div>
    </article>
  </section>
</body>
</html>`;

const SAMPLE_ARTICLE_HTML = `<!doctype html>
<html>
<head>
  <title>Full Article Title</title>
  <meta property="og:title" content="Deep Dive into Edge Isolates" />
  <meta property="og:image" content="/og/edge.png" />
  <link rel="canonical" href="https://news.example.com/posts/persian-tech" />
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "NewsArticle",
    "headline": "Deep Dive into Edge Isolates",
    "author": { "name": "Reza" },
    "datePublished": "2026-12-29T09:15:00Z",
    "articleBody": "This is the full extracted article body from JSON-LD containing rich engineering details about V8 isolates, SQLite WAL mode, and deterministic deduplication."
  }
  </script>
</head>
<body>
  <nav>Menu noise</nav>
  <article><p>Short HTML body.</p></article>
  <script>alert('xss')</script>
</body>
</html>`;

describe('Phase 4 URL guard, SSRF blocker, and pure-JS extractors', () => {
  it('parses, resolves, canonicalizes URLs and blocks private/obfuscated SSRF targets', () => {
    expect(resolveHttpUrl('https://news.example.com/blog/2026/post', '../img/a.png')).toBe(
      'https://news.example.com/blog/img/a.png',
    );
    expect(resolveHttpUrl('https://news.example.com/a', '//cdn.example.com/x.jpg')).toBe(
      'https://cdn.example.com/x.jpg',
    );
    expect(resolveHttpUrl('https://news.example.com/', 'javascript:alert(1)')).toBeNull();

    // Canonical URL strips tracking query params, fragments, default ports, trailing slash
    expect(
      canonicalizeUrl(
        'HTTPS://News.Example.com:443/posts/1/?b=2&utm_source=tg&fbclid=xyz&a=1#frag',
      ),
    ).toBe('https://news.example.com/posts/1?a=1&b=2');

    // Public URLs pass
    expect(assertPublicHttpUrl('https://blog.example.com/rss.xml').host).toBe('blog.example.com');
    expect(assertPublicHttpUrl('https://1.1.1.1/feed').host).toBe('1.1.1.1');

    // SSRF vectors are rejected
    const blocked = [
      'file:///etc/passwd',
      'ftp://example.com/feed.xml',
      'https://user:secret@example.com/feed.xml',
      'http://localhost/admin',
      'http://api.internal/secrets',
      'http://redis:6379/',
      'http://127.0.0.1/status',
      'http://10.0.0.5/internal',
      'http://172.16.4.2/internal',
      'http://192.168.1.1/router',
      'http://169.254.169.254/latest/meta-data/',
      'http://100.64.0.1/cgnat',
      'http://2130706433/', // decimal 127.0.0.1
      'http://0x7f000001/', // hex 127.0.0.1
      'http://0177.0.0.1/', // octal 127.0.0.1
      'http://127.1/', // shorthand 127.0.0.1
      'http://[::1]/',
      'http://[::ffff:127.0.0.1]/',
      'http://[::ffff:169.254.169.254]/',
      'http://[fc00::1]/',
      'http://[fe80::1]/',
    ];
    for (const bad of blocked) {
      expect(() => assertPublicHttpUrl(bad), `expected SSRF block for ${bad}`).toThrow();
    }

    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);
    expect(isPrivateOrReservedIp('2606:4700:4700::1111')).toBe(false);
    expect(isPrivateOrReservedIp('::ffff:7f00:1')).toBe(true);
  });

  it('extracts RSS 2.0, Atom 1.0, JSON API, XML Sitemaps, and Configurable HTML accurately', () => {
    // 1. RSS 2.0
    const rss = parseFeed(SAMPLE_RSS, 'https://news.example.com/feed.xml');
    expect(rss).toHaveLength(2);
    expect(rss[0]!.title).toBe('AI Agents & Open Source — 2026 Report');
    expect(rss[0]!.author).toBe('Sara Rahimi');
    expect(rss[0]!.tags).toEqual(['AI', 'OpenSource']);
    expect(rss[0]!.bodyText).toContain('Autonomous open-source AI agents');
    expect(rss[0]!.media.map((m) => `${m.type}:${m.url}`)).toEqual([
      'image:https://cdn.example.com/hero.jpg',
      'video:https://cdn.example.com/demo.mp4',
      'image:https://news.example.com/images/agent-chart.png',
    ]);
    expect(rss[1]!.url).toBe('https://news.example.com/posts/persian-tech');

    // 2. Atom 1.0
    const atom = parseFeed(SAMPLE_ATOM, 'https://releases.example.com/atom.xml');
    expect(atom).toHaveLength(1);
    expect(atom[0]!.url).toBe('https://releases.example.com/v4.2');
    expect(atom[0]!.author).toBe('Core Team');
    expect(atom[0]!.tags).toEqual(['Releases']);

    // 3. JSON API (including prototype-pollution blocking)
    const apiPayload = JSON.stringify({
      data: {
        articles: [
          {
            uid: 'a-7',
            headline: '<b>Breaking</b> Edge Release',
            link: '/edge-release',
            content: { rendered: '<p>Full JSON API content.</p>' },
            media: [{ url: 'https://cdn.example.com/api-img.png' }],
            published_at: '2026-12-29T11:00:00Z',
          },
        ],
      },
    });
    const apiItems = parseJsonApi(
      apiPayload,
      'https://api.example.com/v1/news',
      normalizeSourceConfig({
        itemsPath: 'data.articles',
        idPath: 'uid',
        titlePath: 'headline',
        bodyPath: 'content.rendered',
        imagePath: 'media[0].url',
        authorPath: '__proto__.toString',
      }),
    );
    expect(apiItems).toHaveLength(1);
    expect(apiItems[0]!.title).toBe('Breaking Edge Release');
    expect(apiItems[0]!.author).toBeNull();
    expect(apiItems[0]!.media[0]?.url).toBe('https://cdn.example.com/api-img.png');

    // 4. XML Sitemap Index & URLSet
    const idx = parseSitemap(
      `<sitemapindex><sitemap><loc>https://news.example.com/sm-1.xml</loc></sitemap></sitemapindex>`,
      'https://news.example.com/sitemap.xml',
    );
    expect(idx.kind).toBe('index');
    expect(idx.subSitemaps).toEqual(['https://news.example.com/sm-1.xml']);

    const urlset = parseSitemap(
      `<urlset xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
         <url>
           <loc>https://news.example.com/old-post</loc>
           <lastmod>2026-12-01T00:00:00Z</lastmod>
         </url>
         <url>
           <loc>https://news.example.com/new-post</loc>
           <lastmod>2026-12-29T00:00:00Z</lastmod>
           <image:image><image:loc>https://cdn.example.com/sm.jpg</image:loc></image:image>
         </url>
       </urlset>`,
      'https://news.example.com/sm-1.xml',
    );
    expect(urlset.kind).toBe('urlset');
    expect(urlset.entries[0]!.url).toBe('https://news.example.com/new-post');
    expect(urlset.entries[0]!.images).toEqual(['https://cdn.example.com/sm.jpg']);

    // 5. Configurable HTML List + Link Pattern + Single Article JSON-LD
    const htmlItems = extractHtmlSource(
      SAMPLE_HTML_LIST,
      'https://news.example.com/',
      normalizeSourceConfig({
        itemSelector: 'article.news-card',
        titleSelector: 'h2.headline a',
        contentSelector: '.excerpt',
        imageSelector: 'img.cover',
        linkPattern: '/articles/',
      }),
    );
    expect(htmlItems).toHaveLength(1);
    expect(htmlItems[0]!.title).toBe('Quantum Computing Milestone');
    expect(htmlItems[0]!.url).toBe('https://news.example.com/articles/quantum-leap');
    expect(htmlItems[0]!.media[0]?.url).toBe('https://cdn.example.com/quantum.webp');

    const article = extractArticleFromHtml(
      SAMPLE_ARTICLE_HTML,
      'https://news.example.com/posts/persian-tech',
    );
    expect(article.title).toBe('Deep Dive into Edge Isolates');
    expect(article.author).toBe('Reza');
    expect(article.bodyText).toContain('deterministic deduplication');
    expect(article.bodyText).not.toContain('alert');
    expect(article.media[0]?.url).toBe('https://news.example.com/og/edge.png');
  });
});

describe('Phase 4 SourceService: encryption AAD, quotas, test-run, dedup, 304, backoff & scheduler', () => {
  it('enforces quotas, encrypts credentials with channel AAD, deduplicates across sources, and schedules durable polls', async () => {
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());

    const capturedHeaders: Array<{ url: string; headers: Record<string, string> }> = [];
    let rssMode: 'ok' | '304' | 'fail' = 'ok';

    const mockFetch: HttpFetch = async (url, init) => {
      capturedHeaders.push({ url, headers: { ...(init?.headers ?? {}) } });
      if (url === 'https://news.example.com/feed.xml') {
        if (rssMode === 'fail') return makeResponse('Server Down', { status: 503, url });
        if (rssMode === '304' && init?.headers?.['If-None-Match'] === '"etag-v1"') {
          return makeResponse('', { status: 304, url, headers: { etag: '"etag-v1"' } });
        }
        return makeResponse(SAMPLE_RSS, {
          status: 200,
          url,
          headers: { etag: '"etag-v1"', 'last-modified': 'Tue, 29 Dec 2026 10:30:00 GMT' },
        });
      }
      if (url === 'https://news.example.com/posts/persian-tech') {
        return makeResponse(SAMPLE_ARTICLE_HTML, { status: 200, url });
      }
      if (url === 'https://mirror.example.com/api.json') {
        // Syndicated duplicate of post-101 with DIFFERENT URL but identical normalized title + body!
        return makeResponse(
          JSON.stringify({
            items: [
              {
                id: 'mirror-1',
                title: 'AI Agents & Open Source — 2026 Report',
                url: 'https://mirror.example.com/repost/ai-agents',
                content:
                  'Autonomous open-source AI agents are transforming workflows across teams. Portable TypeScript cores run everywhere.',
              },
              {
                id: 'mirror-2',
                title: 'Unique API Story',
                url: 'https://mirror.example.com/unique',
                content: 'Completely unique story only on the JSON API source.',
              },
            ],
          }),
          { status: 200, url },
        );
      }
      if (url === 'https://site.example.com/sitemap.xml') {
        return makeResponse(
          `<sitemapindex><sitemap><loc>https://site.example.com/sub.xml</loc></sitemap></sitemapindex>`,
          { status: 200, url },
        );
      }
      if (url === 'https://site.example.com/sub.xml') {
        return makeResponse(
          `<urlset><url><loc>https://site.example.com/news/launch-day</loc><lastmod>2026-12-29T10:00:00Z</lastmod></url></urlset>`,
          { status: 200, url },
        );
      }
      return makeResponse('Not found', { status: 404, url });
    };

    const secretBox = SecretBox.fromBase64Key(SecretBox.generateKeyBase64());
    const app = createApp({
      db,
      api: {
        async call(method, params) {
          const p = params as Record<string, unknown> | undefined;
          if (method === 'getMe') return { id: 999, is_bot: true, first_name: 'OG' } as never;
          if (method === 'getChat') {
            return {
              id: Number(p?.chat_id),
              type: 'channel',
              title: `Chan ${String(p?.chat_id)}`,
            } as never;
          }
          if (method === 'getChatMember') {
            const uid = Number(p?.user_id);
            if (uid === 999) return { status: 'administrator', can_post_messages: true } as never;
            return { status: 'creator' } as never;
          }
          return true as never;
        },
      },
      fetch: mockFetch,
      clock,
      logger: createConsoleLogger('error'),
      secretBox,
      superAdminIds: [1],
    });

    await app.users.upsertFromTelegram({ id: 1, firstName: 'Admin', isBootstrapSuperAdmin: true });
    await app.users.upsertFromTelegram({ id: 10, firstName: 'Owner' });
    await app.users.upsertFromTelegram({ id: 20, firstName: 'Outsider' });

    const { channel } = await app.channels.registerChannel(10, -100111222333);

    // 1. Create RSS source with encrypted Bearer credentials + full article fetch
    const rssSource = await app.sources.createSource(10, channel.id, {
      name: 'Main Tech RSS',
      kind: 'rss',
      url: 'https://news.example.com/feed.xml',
      config: { fetchFullArticle: true, maxFullArticleFetches: 2 },
      credentials: { authType: 'bearer', token: 'super-secret-feed-token-xyz' },
    });
    expect(rssSource.hasCredentials).toBe(true);

    // Verify plaintext token is NEVER stored in SQLite, AND cross-channel AAD swap fails!
    const rawRow = await db.get<{ credentials_enc: string }>(
      'SELECT credentials_enc FROM sources WHERE id = ?',
      [rssSource.id],
    );
    expect(rawRow?.credentials_enc).toBeTruthy();
    expect(rawRow?.credentials_enc).not.toContain('super-secret-feed-token-xyz');
    await expect(
      secretBox.decrypt(rawRow!.credentials_enc, `channel:${channel.id + 99}`),
    ).rejects.toThrow();

    // Outsider cannot read/test/edit another tenant's source
    await expect(app.sources.testSource(20, rssSource.id)).rejects.toThrow(/permission/i);

    // 2. Dry-run testSource does NOT insert into content_items
    const testRes = await app.sources.testSource(10, rssSource.id);
    expect(testRes.httpStatus).toBe(200);
    expect(testRes.foundCount).toBe(2);
    expect(testRes.newCount).toBe(2);
    expect(testRes.duplicateCount).toBe(0);
    expect(
      capturedHeaders.some((h) => h.headers.Authorization === 'Bearer super-secret-feed-token-xyz'),
    ).toBe(true);
    const itemsAfterTest = await app.sources.listChannelItems(10, channel.id);
    expect(itemsAfterTest.total).toBe(0);

    // 3. Schedule & run durable background poll via JobQueue!
    const enqueued = await app.scheduleDueSources();
    expect(enqueued).toBe(1);
    const tick = await app.tickJobs();
    expect(tick.completed).toBe(1);

    const itemsAfterPoll = await app.sources.listChannelItems(10, channel.id);
    expect(itemsAfterPoll.total).toBe(2);
    // Verify full-article enrichment populated JSON-LD body on the Persian post!
    const enriched = itemsAfterPoll.items.find((i) => i.canonicalUrl?.includes('persian-tech'));
    expect(enriched?.bodyText).toContain('deterministic deduplication');

    // 4. Conditional HTTP 304 Not Modified on next poll cycle
    clock.advance(901);
    rssMode = '304';
    const poll304 = await app.sources.pollSource(rssSource.id);
    expect(poll304.status).toBe('not_modified');
    expect(poll304.insertedCount).toBe(0);

    // 5. Failing source applies exponential backoff and recovers cleanly
    clock.advance(901);
    rssMode = 'fail';
    const fail1 = await app.sources.pollSource(rssSource.id);
    expect(fail1.status).toBe('error');
    const afterFail = (await app.sources.getSourceForActor(10, rssSource.id)).source;
    expect(afterFail.consecutiveErrors).toBe(1);
    expect(afterFail.lastError).toContain('503');

    // 6. Add 2nd source (JSON API) with Basic Auth -> cross-source syndicated duplicate is detected!
    const apiSource = await app.sources.createSource(10, channel.id, {
      name: 'Mirror JSON API',
      kind: 'api',
      url: 'https://mirror.example.com/api.json',
      credentials: { authType: 'basic', username: 'bot', password: 'pw' },
    });
    const apiPoll = await app.sources.pollSourceManual(10, apiSource.id);
    expect(apiPoll.status).toBe('ok');
    expect(apiPoll.foundCount).toBe(2);
    expect(apiPoll.insertedCount).toBe(1); // only "Unique API Story" is genuinely new!
    expect(apiPoll.duplicateCount).toBe(1); // syndicated copy caught by contentHash!
    expect(capturedHeaders.some((h) => h.headers.Authorization === 'Basic Ym90OnB3')).toBe(true);

    // 7. Add 3rd source (XML Sitemap with Sitemap Index expansion)
    const smSource = await app.sources.createSource(10, channel.id, {
      name: 'Site Sitemap',
      kind: 'sitemap',
      url: 'https://site.example.com/sitemap.xml',
    });
    const smPoll = await app.sources.pollSourceManual(10, smSource.id);
    expect(smPoll.status).toBe('ok');
    expect(smPoll.insertedCount).toBe(1);
    const itemsAfterSm = await app.sources.listChannelItems(10, channel.id);
    expect(itemsAfterSm.items.some((i) => i.title === 'launch day')).toBe(true);

    // 8. Free plan caps sources per channel at 3 -> 4th source rejected with LIMIT_EXCEEDED!
    await expect(
      app.sources.createSource(10, channel.id, {
        kind: 'html',
        url: 'https://fourth.example.com/',
      }),
    ).rejects.toThrow(/allows up to 3 source/i);

    // 9. Global automation kill-switch pauses scheduled polling
    await app.platformSettings.setGlobalAutomation(1, false);
    const srcRepo = new SourceRepository(db, clock);
    await srcRepo.update(smSource.id, { nextPollAt: clock.now() - 10 });
    expect(await app.scheduleDueSources()).toBe(0);
    const skipped = await app.sources.pollSource(smSource.id);
    expect(skipped.status).toBe('skipped');
    expect(skipped.reason).toBe('global_automation_disabled');

    await db.close();
  });
});
