import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createApp,
  createConsoleLogger,
  exportPortableSnapshot,
  importPortableSnapshot,
  migrate,
  type PortableSnapshot,
  SecretBox,
} from '@opengenerate/core';
import { describe, expect, it } from 'vitest';
import { PostgresDriver } from '../src/drivers/postgres.js';
import { SqliteDriver } from '../src/drivers/sqlite.js';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const CLI_DIST = resolve(HERE, '../dist/cli.js');
const PG_URL = process.env.TEST_DATABASE_URL;

function fakeClock(start = 1_770_000_000) {
  return { now: () => start };
}

describe('Phase 9 Portable Snapshot Export/Import (SQLite ↔ PostgreSQL 16) & Node CLI Ops', () => {
  it('exports SHA-256 verified snapshot, catches tampering, supports secret redaction, and round-trips SQLite → SQLite (and SQLite ↔ Postgres 16 when available)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'og-portability-'));
    try {
      const clock = fakeClock();
      const key = SecretBox.generateKeyBase64();
      const secretBox = SecretBox.fromBase64Key(key);

      // 1. Seed a rich multi-domain SQLite database across Phases 0–8
      const srcDb = new SqliteDriver(join(dir, 'source.db'));
      await migrate(srcDb, clock.now());

      const app = createApp({
        db: srcDb,
        clock,
        logger: createConsoleLogger('error'),
        secretBox,
        superAdminIds: [1],
        fetch: async () => ({
          status: 200,
          ok: true,
          url: 'https://example.com',
          headers: { get: () => 'application/json' },
          text: async () => '{}',
          json: async () => ({}) as never,
        }),
        api: {
          call: async (method: string, params?: Record<string, unknown>) => {
            if (method === 'getMe') return { id: 999, is_bot: true, first_name: 'OG' };
            if (method === 'getChat') {
              return {
                id: Number(params?.chat_id),
                type: 'channel',
                title: 'Portable Channel',
                linked_chat_id: -100888,
              };
            }
            if (method === 'getChatMember') {
              if (Number(params?.user_id) === 999) {
                return { status: 'administrator', can_post_messages: true };
              }
              return { status: 'creator' };
            }
            return true;
          },
        } as never,
      });

      await app.users.upsertFromTelegram({
        id: 1,
        firstName: 'Admin',
        isBootstrapSuperAdmin: true,
      });
      await app.users.setLocale(1, 'en');
      await app.users.upsertFromTelegram({ id: 77, firstName: 'Creator' });
      await app.users.setLocale(77, 'fa');
      await app.plans.ensureDefaultPlans();
      const proPlan = (await app.plans.listPublicPlans()).find((p) => p.slug === 'pro')!;
      await app.plans.activatePlanForUser(77, proPlan.id);
      await app.wallet.adminAdjust(1, 77, 350, 'Welcome bonus');

      const prov = await app.ai.createProvider(1, {
        scope: 'public',
        name: 'Portable AI',
        adapter: 'openai_compat',
        baseUrl: 'https://portable-ai.example.com/v1',
        apiKey: 'sk-super-secret-portable-key',
      });
      await app.ai.addModel(1, prov.id, { modelId: 'gpt-portable', role: 'default' });

      const { channel } = await app.channels.registerChannel(77, -100555);
      const src = await app.sources.createSource(77, channel.id, {
        name: 'Portable RSS',
        kind: 'rss',
        url: 'https://portable.example.com/feed.xml',
        credentials: { authType: 'bearer', token: 'rss-bearer-secret' },
      });
      const item = await app.contentItems.insertIfNew({
        channelId: channel.id,
        sourceId: src.id,
        externalId: 'p1',
        dedupeHash: 'port-dh-1',
        contentHash: 'port-ch-1',
        canonicalUrl: 'https://portable.example.com/article-1',
        title: 'Portable Article',
        bodyText: 'Full portable article text.',
        summary: 'Short summary',
        author: 'Author',
        publishedAt: clock.now(),
        media: [],
        tags: ['OSS'],
      });
      const post = await app.posts.createIfAbsent({
        channelId: channel.id,
        contentItemId: item.item!.id,
        status: 'scheduled',
        title: 'Portable Article',
        bodyHtml: 'Portable post body.',
        summary: 'Short summary',
        category: 'Tech',
        hashtags: ['#OSS'],
        relevanceScore: 95,
        isAd: false,
        adReason: null,
        mediaType: null,
        mediaUrl: null,
        sourceUrl: item.item!.canonicalUrl,
        renderedHtml: '<b>Portable Article</b>\n\nPortable post body.',
        scheduledFor: clock.now(),
        aiProviderId: prov.id,
        aiModelId: 'gpt-portable',
      });
      await app.posts.markPublished(post.post.id, 901);
      await app.qaInteractions.createPendingIfAbsent({
        channelId: channel.id,
        discussionChatId: -100888,
        threadRootMsgId: 2001,
        channelMessageId: 901,
        postId: post.post.id,
        askerUserId: 500,
        askerName: '@reader',
        questionMessageId: 2002,
        questionText: 'Is this portable?',
        fallbackPostText: null,
      });
      await app.broadcasts.createDraft(1, 'all', '<b>Portable Announcement</b>');

      // 2. Export full snapshot & redacted snapshot
      const snapshot = await exportPortableSnapshot(srcDb, { now: clock.now() });
      expect(snapshot.sourceDialect).toBe('sqlite');
      expect(snapshot.redactedSecrets).toBe(false);
      expect(snapshot.rowCounts.users).toBe(2);
      expect(snapshot.rowCounts.channels).toBe(1);
      expect(snapshot.rowCounts.posts).toBe(1);
      expect(snapshot.rowCounts.qa_interactions).toBe(1);
      expect(snapshot.rowCounts.broadcasts).toBe(1);

      const redacted = await exportPortableSnapshot(srcDb, {
        redactSecrets: true,
        now: clock.now(),
      });
      expect(redacted.redactedSecrets).toBe(true);
      expect(redacted.tables.ai_providers?.[0]?.api_key_enc).toBeNull();
      expect(redacted.tables.sources?.[0]?.credentials_enc).toBeNull();

      await srcDb.close();

      // 3. Tampered snapshot is strictly rejected by SHA-256 verification
      const tampered: PortableSnapshot = structuredClone(snapshot);
      tampered.tables.users![0]!.first_name = 'Tampered!';
      const badDb = new SqliteDriver(join(dir, 'tampered.db'));
      await expect(importPortableSnapshot(badDb, tampered)).rejects.toThrow(/SHA-256/i);
      await badDb.close();

      // 4. Import into fresh SQLite DB -> verify exact parity, secret decryption, and idempotent merge
      const restoredDb = new SqliteDriver(join(dir, 'restored.db'));
      const res1 = await importPortableSnapshot(restoredDb, snapshot, { mode: 'replace' });
      expect(res1.rowsInserted).toBeGreaterThanOrEqual(10);

      // Re-importing with merge skips all existing rows cleanly
      const resMerge = await importPortableSnapshot(restoredDb, snapshot, { mode: 'merge' });
      expect(resMerge.rowsInserted).toBe(0);
      expect(resMerge.rowsSkipped).toBe(res1.rowsInserted);

      // Encrypted AI key STILL decrypts with the same SecretBox & AAD!
      const restoredProvRow = await restoredDb.get<{ api_key_enc: string }>(
        'SELECT api_key_enc FROM ai_providers WHERE id = ?',
        [prov.id],
      );
      expect(await secretBox.decrypt(restoredProvRow!.api_key_enc, 'ai:public')).toBe(
        'sk-super-secret-portable-key',
      );
      await restoredDb.close();

      // 5. Cross-dialect SQLite → PostgreSQL 16 → SQLite round-trip (runs in local Docker & CI!)
      if (PG_URL) {
        const pgDb = new PostgresDriver(PG_URL);
        try {
          // Use an isolated schema so we don't touch postgres.test.ts's public schema
          await pgDb.execBatch([
            'DROP SCHEMA IF EXISTS og_port_test CASCADE',
            'CREATE SCHEMA og_port_test',
          ]);
          const schemaUrl = PG_URL.includes('?')
            ? `${PG_URL}&options=-c%20search_path%3Dog_port_test`
            : `${PG_URL}?options=-c%20search_path%3Dog_port_test`;
          const pgIsolated = new PostgresDriver(schemaUrl);
          try {
            const pgImport = await importPortableSnapshot(pgIsolated, snapshot, {
              mode: 'replace',
              now: clock.now(),
            });
            expect(pgImport.dialect).toBe('postgres');
            expect(pgImport.rowsInserted).toBe(res1.rowsInserted);
            expect(pgImport.sequencesSynced).toBeGreaterThan(0);

            // CRITICAL: Insert a brand-new row in an auto-increment table on Postgres 16
            // to prove identity sequences were properly advanced past imported IDs!
            const newBcast = await pgIsolated.run(
              `INSERT INTO broadcasts (created_by, target_audience, body_html, status, created_at, updated_at)
               VALUES (?, 'all', '<b>Post-Migration Insert</b>', 'draft', ?, ?)
               RETURNING id`,
              [1, clock.now(), clock.now()],
            );
            expect(Number(newBcast.rows[0]?.id)).toBeGreaterThan(1);

            // Export back from PostgreSQL 16 -> import into SQLite!
            const pgSnapshot = await exportPortableSnapshot(pgIsolated, { now: clock.now() });
            expect(pgSnapshot.sourceDialect).toBe('postgres');
            expect(pgSnapshot.rowCounts.broadcasts).toBe(2);

            const backToSqlite = new SqliteDriver(join(dir, 'from-pg.db'));
            const backRes = await importPortableSnapshot(backToSqlite, pgSnapshot, {
              mode: 'replace',
            });
            expect(backRes.rowsInserted).toBe(res1.rowsInserted + 1);
            await backToSqlite.close();
          } finally {
            await pgIsolated.close();
            await pgDb.execBatch(['DROP SCHEMA IF EXISTS og_port_test CASCADE']);
          }
        } finally {
          await pgDb.close();
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('executes compiled Node CLI commands (keygen, migrate, doctor, backup, restore, export, import)', () => {
    if (!existsSync(CLI_DIST)) {
      throw new Error(`Compiled CLI not found at ${CLI_DIST}. Run pnpm build first.`);
    }
    const dir = mkdtempSync(join(tmpdir(), 'og-cli-ops-'));
    try {
      const dbPath = join(dir, 'live.db');
      const backupPath = join(dir, 'live.backup.db');
      const exportPath = join(dir, 'snapshot.json');
      const restoreDbPath = join(dir, 'imported.db');

      const key = execFileSync(process.execPath, [CLI_DIST, 'keygen'], {
        encoding: 'utf8',
      }).trim();
      expect(key.length).toBeGreaterThan(30);

      const baseEnv = {
        ...process.env,
        DATABASE_URL: '',
        SQLITE_PATH: dbPath,
        BOT_TOKEN: '123456:TEST-TOKEN-CLI',
        ENCRYPTION_KEY: key,
      };

      // migrate
      execFileSync(process.execPath, [CLI_DIST, 'migrate'], { env: baseEnv, encoding: 'utf8' });
      expect(existsSync(dbPath)).toBe(true);

      // doctor
      const docOut = execFileSync(process.execPath, [CLI_DIST, 'doctor'], {
        env: baseEnv,
        encoding: 'utf8',
      });
      expect(docOut).toContain('[OK  ] ENCRYPTION_KEY');
      expect(docOut).toContain('[OK  ] Database (sqlite)');

      // backup & restore
      execFileSync(process.execPath, [CLI_DIST, 'backup', backupPath], {
        env: baseEnv,
        encoding: 'utf8',
      });
      expect(existsSync(backupPath)).toBe(true);
      const restoreOut = execFileSync(process.execPath, [CLI_DIST, 'restore', backupPath], {
        env: baseEnv,
        encoding: 'utf8',
      });
      expect(restoreOut).toContain('Restored SQLite database');

      // export -> import into fresh SQLite DB
      const expOut = execFileSync(
        process.execPath,
        [CLI_DIST, 'export', exportPath, '--redact-secrets'],
        { env: baseEnv, encoding: 'utf8' },
      );
      expect(expOut).toContain('sha256=');
      const parsedSnap = JSON.parse(readFileSync(exportPath, 'utf8')) as PortableSnapshot;
      expect(parsedSnap.redactedSecrets).toBe(true);

      const impOut = execFileSync(process.execPath, [CLI_DIST, 'import', exportPath, '--replace'], {
        env: { ...baseEnv, SQLITE_PATH: restoreDbPath },
        encoding: 'utf8',
      });
      expect(impOut).toContain('Portable snapshot imported');

      // Tampered file fails CLI import with non-zero exit
      parsedSnap.rowCounts.users = 999;
      parsedSnap.tables.users = [{ id: 1, first_name: 'Bad' }];
      const badPath = join(dir, 'bad.json');
      writeFileSync(badPath, JSON.stringify(parsedSnap), 'utf8');
      expect(() =>
        execFileSync(process.execPath, [CLI_DIST, 'import', badPath], {
          env: { ...baseEnv, SQLITE_PATH: restoreDbPath },
          stdio: 'pipe',
        }),
      ).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
