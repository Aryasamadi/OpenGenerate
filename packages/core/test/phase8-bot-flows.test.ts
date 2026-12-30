import type { Update } from '@grammyjs/types';
import {
  createApp,
  createConsoleLogger,
  type HttpFetch,
  JobRetryError,
  migrate,
  SecretBox,
} from '@opengenerate/core';
import { describe, expect, it } from 'vitest';
import { SqliteDriver } from '../../node/src/drivers/sqlite.js';

function fakeClock(start = 1_760_000_000) {
  let t = start;
  return {
    now: () => t,
    advance: (sec: number) => {
      t += sec;
    },
  };
}

describe('Phase 8 Bot Flows: Super-Admin Broadcasts, System Health, DLQ Recovery & Platform Report UI', () => {
  it('runs bilingual edit-in-place Super-Admin broadcast, health, DLQ retry, maintenance & platform report flows', async () => {
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());

    let nextMsgId = 900;
    const sent: Array<{ method: string; chatId?: number; text?: string; toast?: string }> = [];

    const mockFetch: HttpFetch = async () => ({
      status: 200,
      ok: true,
      url: 'https://example.com',
      headers: { get: () => 'application/json' },
      text: async () => '{}',
      json: async () => ({}) as never,
    });

    const app = createApp({
      db,
      clock,
      logger: createConsoleLogger('error'),
      fetch: mockFetch,
      secretBox: SecretBox.fromBase64Key(Buffer.alloc(32, 3).toString('base64')),
      superAdminIds: [1],
      api: {
        call: async (method: string, params?: Record<string, unknown>) => {
          if (method === 'sendMessage' || method === 'editMessageText') {
            sent.push({
              method,
              chatId: Number(params?.chat_id),
              text: String(params?.text ?? ''),
            });
            return {
              message_id: method === 'sendMessage' ? nextMsgId++ : Number(params?.message_id),
            };
          }
          if (method === 'answerCallbackQuery') {
            sent.push({ method, toast: params?.text ? String(params.text) : undefined });
            return true;
          }
          return true;
        },
      } as never,
    });

    // Seed super admin (Persian UI) + 2 Persian users + 1 English user
    await app.users.upsertFromTelegram({ id: 1, firstName: 'Root', isBootstrapSuperAdmin: true });
    await app.users.setLocale(1, 'fa');
    await app.users.upsertFromTelegram({ id: 101, firstName: 'Ali' });
    await app.users.setLocale(101, 'fa');
    await app.users.upsertFromTelegram({ id: 102, firstName: 'Sara' });
    await app.users.setLocale(102, 'fa');
    await app.users.upsertFromTelegram({ id: 103, firstName: 'John' });
    await app.users.setLocale(103, 'en');

    // Create 1 dead job so DLQ UI is exercised
    let shouldFail = true;
    app.runner.register('ops.demo', async () => {
      if (shouldFail) throw new JobRetryError('demo permanent fail', null);
    });
    const deadJobId = (await app.jobs.enqueue('ops.demo', {}))!;
    await app.tickJobs({ batchSize: 5 });

    let updId = 1;
    const cb = async (actorId: number, data: string) => {
      const upd: Update = {
        update_id: updId++,
        callback_query: {
          id: `cb_${updId}`,
          from: { id: actorId, is_bot: false, first_name: 'Actor' },
          chat_instance: 'ci',
          data,
          message: {
            message_id: 900,
            date: clock.now(),
            chat: { id: actorId, type: 'private', first_name: 'Actor' },
          },
        },
      };
      await app.handleUpdate(upd);
    };
    const msg = async (actorId: number, text: string) => {
      const upd: Update = {
        update_id: updId++,
        message: {
          message_id: 1000 + updId,
          date: clock.now(),
          chat: { id: actorId, type: 'private', first_name: 'Actor' },
          from: { id: actorId, is_bot: false, first_name: 'Actor' },
          text,
        },
      };
      await app.handleUpdate(upd);
    };

    // 1. Ordinary user denied from Super-Admin health & broadcasts
    await cb(101, 'adm:hlt');
    expect(sent.some((s) => s.method === 'answerCallbackQuery' && Boolean(s.toast))).toBe(true);

    // 2. Super Admin opens Broadcasts -> New Announcement -> Persian audience -> compose HTML -> preview -> launch
    await cb(1, 'adm:bcl:1');
    expect(sent.at(-1)?.text).toContain('اعلان‌های همگانی پلتفرم');

    await cb(1, 'adm:bcn');
    expect(sent.at(-1)?.text).toContain('گروه مخاطبان هدف');

    await cb(1, 'adm:bca:fa');
    expect(sent.at(-1)?.text).toContain('نگارش متن اعلان');

    await msg(1, '🎉 <b>نسخه جدید آماده است!</b>');
    expect(sent.at(-1)?.text).toContain('پیش‌نمایش پیام');

    const bcasts = await app.broadcasts.listBroadcasts(1, 1);
    expect(bcasts.total).toBe(1);
    const bId = bcasts.items[0]!.id;

    // Launch broadcast and tick job runner -> delivered ONLY to FA users (1, 101, 102), NOT EN user 103!
    await cb(1, `adm:bcs:${bId}`);
    await app.tickJobs({ batchSize: 10 });
    expect(sent.some((m) => m.chatId === 101 && m.text?.includes('نسخه جدید آماده است'))).toBe(
      true,
    );
    expect(sent.some((m) => m.chatId === 102 && m.text?.includes('نسخه جدید آماده است'))).toBe(
      true,
    );
    expect(sent.some((m) => m.chatId === 103 && m.text?.includes('نسخه جدید آماده است'))).toBe(
      false,
    );

    // 3. Super Admin opens System Health -> inspects Dead Jobs -> retries dead job -> runs Maintenance -> views Platform Report
    await cb(1, 'adm:hlt');
    expect(sent.at(-1)?.text).toContain('سلامت سیستم و عملیات');
    expect(sent.at(-1)?.text).toContain('نیازمند توجه');

    await cb(1, 'adm:dlq:1');
    expect(sent.at(-1)?.text).toContain('صف کارهای خطادار');
    expect(sent.at(-1)?.text).toContain('demo permanent fail');

    shouldFail = false;
    await cb(1, `adm:dlr:${deadJobId}:1`);
    expect(sent.at(-1)?.text).toContain('هیچ کار خطاداری وجود ندارد');
    await app.tickJobs({ batchSize: 10 });

    await cb(1, 'adm:mnt');
    expect(sent.at(-1)?.text).toContain('سالم (HEALTHY)');

    await cb(1, 'adm:rep');
    expect(sent.at(-1)?.text).toContain('گزارش جامع آمار و عملیات پلتفرم');

    await db.close();
  });
});
