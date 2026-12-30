import type { Message } from '@grammyjs/types';
import {
  buildQaPrompt,
  createApp,
  createConsoleLogger,
  extractChannelForwardOrigin,
  extractQuestionText,
  type HttpFetch,
  migrate,
  SecretBox,
  sanitizeQaAnswerHtml,
  TelegramApiError,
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

function makeGroupMsg(
  overrides: Omit<Partial<Message>, 'reply_to_message'> & {
    message_id: number;
    reply_to_message?: Message;
  },
): Message {
  return {
    date: 1_750_000_000,
    chat: { id: -100777888, type: 'supergroup', title: 'Tech News Discussion' },
    from: { id: 5001, is_bot: false, first_name: 'Sara', username: 'sara_reader' },
    ...overrides,
  } as Message;
}

describe('Phase 7 Pure-JS Message Parser & Prompt Sanitizer', () => {
  it('extracts channel forward origin across Bot API 7.0+, auto-forward, and legacy payloads', () => {
    const modern = makeGroupMsg({
      message_id: 100,
      is_automatic_forward: true,
      forward_origin: {
        type: 'channel',
        date: 1_750_000_000,
        chat: { id: -100111, type: 'channel', title: 'Tech' },
        message_id: 42,
      },
    });
    expect(extractChannelForwardOrigin(modern)).toEqual({
      channelChatId: -100111,
      channelMessageId: 42,
    });

    const autoOnly = makeGroupMsg({
      message_id: 101,
      is_automatic_forward: true,
      sender_chat: { id: -100111, type: 'channel', title: 'Tech' },
    });
    expect(extractChannelForwardOrigin(autoOnly)).toEqual({
      channelChatId: -100111,
      channelMessageId: null,
    });

    const legacy = {
      ...makeGroupMsg({ message_id: 102 }),
      forward_from_chat: { id: -100111, type: 'channel', title: 'Tech' },
      forward_from_message_id: 88,
    } as unknown as Message;
    expect(extractChannelForwardOrigin(legacy)).toEqual({
      channelChatId: -100111,
      channelMessageId: 88,
    });
  });

  it('parses reply vs mention trigger modes, Persian question marks, /ask, emojis, and moderation commands', () => {
    // Emoji-only reaction ignored
    expect(
      extractQuestionText(makeGroupMsg({ message_id: 1, text: '👍👍🔥' }), 'ogbot', 'reply')
        .matched,
    ).toBe(false);

    // Unrelated group moderation command ignored
    expect(
      extractQuestionText(makeGroupMsg({ message_id: 2, text: '/ban @spammer' }), 'ogbot', 'reply')
        .matched,
    ).toBe(false);

    // /ask addressed to another bot ignored
    expect(
      extractQuestionText(
        makeGroupMsg({ message_id: 3, text: '/ask@otherbot hello' }),
        'ogbot',
        'reply',
      ).matched,
    ).toBe(false);

    // Reply mode accepts plain comment with >= 2 meaningful chars
    const plainReply = extractQuestionText(
      makeGroupMsg({ message_id: 4, text: 'بیشتر توضیح بده لطفا' }),
      'ogbot',
      'reply',
    );
    expect(plainReply.matched).toBe(true);
    expect(plainReply.cleanedQuestion).toBe('بیشتر توضیح بده لطفا');

    // Mention mode rejects plain statement without mention, /ask, or ?/؟
    expect(
      extractQuestionText(
        makeGroupMsg({ message_id: 5, text: 'جالب بود واقعا' }),
        'ogbot',
        'mention',
      ).matched,
    ).toBe(false);

    // Mention mode accepts Persian ؟, @ogbot, and /ask
    expect(
      extractQuestionText(
        makeGroupMsg({ message_id: 6, text: 'تاریخ انتشار نسخه جدید کی هست؟' }),
        'ogbot',
        'mention',
      ).matched,
    ).toBe(true);

    const mentioned = extractQuestionText(
      makeGroupMsg({ message_id: 7, text: '@OgBot what benchmark was used' }),
      'ogbot',
      'mention',
    );
    expect(mentioned.matched).toBe(true);
    expect(mentioned.cleanedQuestion).toBe('what benchmark was used');

    const askCmd = extractQuestionText(
      makeGroupMsg({ message_id: 8, text: '/ask@ogbot summarize the pricing' }),
      'ogbot',
      'mention',
    );
    expect(askCmd.matched).toBe(true);
    expect(askCmd.cleanedQuestion).toBe('summarize the pricing');
  });

  it('sanitizes markdown fences, <br> tags, and broken HTML safely', () => {
    const fenced = sanitizeQaAnswerHtml('```html\n<b>Answer:</b> Line 1<br/>Line 2\n```');
    expect(fenced).toBe('<b>Answer:</b> Line 1\nLine 2');

    const broken = sanitizeQaAnswerHtml('<b>Unclosed tag with <script>alert(1)</script>');
    expect(broken).not.toContain('<script>');
    expect(broken).toContain('&lt;script&gt;');
  });
});

describe('Phase 7 QaService: linked discussion-group Q&A lifecycle, multi-turn, quotas, rate limits & 429 retry', () => {
  it('handles full Q&A lifecycle: context grounding, multi-turn follow-up, trigger modes, rate limits, quotas, 429 zero-rebill retry, group check & dry-run', async () => {
    const db = new SqliteDriver(':memory:');
    const clock = fakeClock();
    await migrate(db, clock.now());

    let aiCallCount = 0;
    let lastAiSystemPrompt = '';
    let lastAiMessages: Array<{ role: string; content: string }> = [];
    let aiShouldFail = false;
    let tgSendMode: 'ok' | 'rate429' | 'forbidden403' = 'ok';
    let groupBotStatus: 'administrator' | 'member' | 'restricted' = 'administrator';
    let nextReplyId = 8000;
    const groupSentMessages: Array<{
      chatId: number;
      text: string;
      replyTo?: number;
    }> = [];
    const chatActions: Array<{ chatId: number; action: string }> = [];

    const mockFetch: HttpFetch = async (_url, init) => {
      aiCallCount++;
      if (aiShouldFail) {
        return {
          status: 503,
          ok: false,
          url: _url,
          headers: { get: () => 'application/json' },
          text: async () => JSON.stringify({ error: { message: 'AI temporarily overloaded' } }),
          json: async () => ({}) as never,
        };
      }
      const body = JSON.parse(init?.body ?? '{}') as {
        messages?: Array<{ role: string; content: string }>;
      };
      const msgs = body.messages ?? [];
      lastAiSystemPrompt = msgs.find((m) => m.role === 'system')?.content ?? '';
      lastAiMessages = msgs.filter((m) => m.role !== 'system');
      const answer =
        lastAiMessages.length > 1
          ? '<b>Follow-up Answer:</b> The latency dropped by 42% in the full benchmark.'
          : '<b>Answer:</b> Based on the article, the release adds zero-copy SQLite backups and 42% lower latency.';
      return {
        status: 200,
        ok: true,
        url: _url,
        headers: { get: () => 'application/json' },
        text: async () =>
          JSON.stringify({
            choices: [{ message: { content: answer }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 180, completion_tokens: 35 },
          }),
        json: async () => ({}) as never,
      };
    };

    const app = createApp({
      db,
      clock,
      logger: createConsoleLogger('error'),
      fetch: mockFetch,
      secretBox: SecretBox.fromBase64Key(Buffer.alloc(32, 9).toString('base64')),
      superAdminIds: [1],
      api: {
        call: async (method: string, params?: Record<string, unknown>) => {
          if (method === 'getMe') {
            return {
              id: 999,
              is_bot: true,
              first_name: 'OpenGenerate',
              username: 'opengenerate_bot',
            };
          }
          if (method === 'getChat') {
            if (Number(params?.chat_id) === -100111) {
              return {
                id: -100111,
                type: 'channel',
                title: 'Tech Daily',
                username: 'techdaily',
                linked_chat_id: -100777888,
              };
            }
            return {
              id: -100777888,
              type: 'supergroup',
              title: 'Tech Daily Comments',
            };
          }
          if (method === 'getChatMember') {
            if (Number(params?.chat_id) === -100777888 && Number(params?.user_id) === 999) {
              if (groupBotStatus === 'restricted') {
                return { status: 'restricted', is_member: true, can_send_messages: false };
              }
              return { status: groupBotStatus };
            }
            if (Number(params?.user_id) === 999) {
              return { status: 'administrator', can_post_messages: true, can_edit_messages: true };
            }
            return { status: 'creator' };
          }
          if (method === 'sendChatAction') {
            chatActions.push({
              chatId: Number(params?.chat_id),
              action: String(params?.action),
            });
            return true;
          }
          if (method === 'sendMessage') {
            if (tgSendMode === 'rate429') {
              throw new TelegramApiError('sendMessage', 429, 'Too Many Requests: retry after 12', {
                retry_after: 12,
              });
            }
            if (tgSendMode === 'forbidden403') {
              throw new TelegramApiError(
                'sendMessage',
                403,
                'Forbidden: bot was kicked from group',
              );
            }
            const id = nextReplyId++;
            const replyParams = params?.reply_parameters as { message_id?: number } | undefined;
            groupSentMessages.push({
              chatId: Number(params?.chat_id),
              text: String(params?.text ?? ''),
              replyTo: replyParams?.message_id,
            });
            return { message_id: id };
          }
          return true;
        },
      } as never,
    });

    // Setup admin, Pro-plan channel owner, public AI provider with a `qa` model, and a published post
    await app.users.upsertFromTelegram({ id: 1, firstName: 'Root', isBootstrapSuperAdmin: true });
    await app.users.setLocale(1, 'en');
    await app.users.upsertFromTelegram({ id: 10, firstName: 'Owner' });
    await app.users.setLocale(10, 'en');
    await app.plans.ensureDefaultPlans();
    const plans = await app.plans.listPublicPlans();
    const proPlan = plans.find((p) => p.slug === 'pro')!;
    await app.plans.activatePlanForUser(10, proPlan.id);

    const prov = await app.ai.createProvider(1, {
      scope: 'public',
      name: 'QA LLM',
      adapter: 'openai_compat',
      baseUrl: 'https://qa-llm.example.com/v1',
      apiKey: 'sk-qa-secret',
    });
    const qaModel = await app.ai.addModel(1, prov.id, {
      modelId: 'gpt-4o-mini-qa',
      role: 'qa',
    });
    expect(qaModel.role).toBe('qa');

    const { channel } = await app.channels.registerChannel(10, -100111);
    expect(channel.linkedChatId).toBe(-100777888);

    // Enable Q&A with custom instructions
    await app.channels.updateContentConfig(10, channel.id, {
      qaEnabled: true,
      qaCooldownSec: 30,
      qaMaxAnswerWords: 120,
      qaSystemPrompt: 'Always keep answers friendly and technical.',
    });

    // Create a source, discovered item (with FULL bodyText!), and published post (telegramMessageId = 55)
    const source = await app.sources.createSource(10, channel.id, {
      name: 'Tech Feed',
      kind: 'rss',
      url: 'https://tech.example.com/rss.xml',
    });
    const insItem = await app.contentItems.insertIfNew({
      channelId: channel.id,
      sourceId: source.id,
      externalId: null,
      dedupeHash: 'qa-post-item-1',
      contentHash: 'qa-post-content-1',
      canonicalUrl: 'https://tech.example.com/sqlite-backup-release',
      title: 'SQLite Zero-Copy Release',
      summary: 'New zero-copy SQLite snapshot feature.',
      bodyText:
        'Detailed technical article: Version 2.4 introduces zero-copy SQLite backups and reduces tail latency by 42% under heavy read workloads.',
      author: null,
      publishedAt: clock.now(),
      media: [],
      tags: [],
    });
    const sourceItem = insItem.item!;
    const createdPost = await app.posts.createIfAbsent({
      channelId: channel.id,
      contentItemId: sourceItem.id,
      status: 'scheduled',
      title: 'SQLite Zero-Copy Release',
      bodyHtml: 'New release brings zero-copy backups.',
      summary: 'Zero-copy SQLite backups.',
      category: 'Database',
      hashtags: ['#SQLite'],
      relevanceScore: 95,
      isAd: false,
      adReason: null,
      mediaType: null,
      mediaUrl: null,
      sourceUrl: sourceItem.canonicalUrl,
      renderedHtml: '<b>SQLite Zero-Copy Release</b>\n\nNew release brings zero-copy backups.',
      scheduledFor: clock.now(),
      aiProviderId: prov.id,
      aiModelId: 'gpt-4o-mini-qa',
    });
    await app.posts.markPublished(createdPost.post.id, 55);

    // 1. Auto-forward arrives in linked discussion group -> indexed cleanly, NEVER replied to!
    const autoFwd = makeGroupMsg({
      message_id: 2001,
      from: { id: 777000, is_bot: false, first_name: 'Telegram' },
      is_automatic_forward: true,
      sender_chat: { id: -100111, type: 'channel', title: 'Tech Daily' },
      forward_origin: {
        type: 'channel',
        date: clock.now(),
        chat: { id: -100111, type: 'channel', title: 'Tech Daily' },
        message_id: 55,
      },
      text: 'SQLite Zero-Copy Release\n\nNew release brings zero-copy backups.',
    });
    const fwdRes = await app.qa.handleGroupMessage(autoFwd);
    expect(fwdRes.status).toBe('indexed_forward');
    expect(groupSentMessages).toHaveLength(0);

    // 2. Human mentions OpenGenerate while replying to the auto-forwarded post (KV cache resolves channelMessageId=55!)
    const q1 = makeGroupMsg({
      message_id: 2002,
      text: 'OpenGenerate How much did latency drop in the benchmark?',
      reply_to_message: {
        message_id: 2001,
        date: clock.now(),
        chat: { id: -100777888, type: 'supergroup', title: 'Tech Daily Comments' },
        is_automatic_forward: true,
        sender_chat: { id: -100111, type: 'channel', title: 'Tech Daily' },
        text: 'SQLite Zero-Copy Release',
      } as Message,
    });
    const r1 = await app.qa.handleGroupMessage(q1);
    expect(r1.status).toBe('queued');
    expect(r1.interactionId).toBeGreaterThan(0);

    // Duplicate delivery of the exact same message_id is rejected idempotently
    const r1Dup = await app.qa.handleGroupMessage(q1);
    expect(r1Dup.status).toBe('rate_limited'); // cooldown already active for Sara

    // Execute queued qa.answer job
    const tick1 = await app.tickJobs({ batchSize: 10 });
    expect(tick1.completed).toBe(1);
    expect(aiCallCount).toBe(1);
    expect(chatActions).toHaveLength(1);
    expect(chatActions[0]?.action).toBe('typing');
    // Verify the AI received BOTH the full original ContentItem article AND custom qaSystemPrompt!
    expect(lastAiSystemPrompt).toContain('reduces tail latency by 42%');
    expect(lastAiSystemPrompt).toContain('Always keep answers friendly and technical.');
    expect(groupSentMessages).toHaveLength(1);
    expect(groupSentMessages[0]?.chatId).toBe(-100777888);
    expect(groupSentMessages[0]?.replyTo).toBe(2002);
    expect(groupSentMessages[0]?.text).toContain('42% lower latency');

    const botReply1Id = 8000;
    const saved1 = await app.qaInteractions.getById(r1.interactionId!);
    expect(saved1?.status).toBe('answered');
    expect(saved1?.botReplyMessageId).toBe(botReply1Id);
    expect(saved1?.postId).toBe(createdPost.post.id);

    // Verify daily usage counters tracked BOTH qaAnswers and aiRequests
    const entAfter1 = await app.plans.getUserEntitlements(10);
    expect(entAfter1.usageToday.qaAnswers).toBe(1);
    expect(entAfter1.usageToday.aiRequests).toBe(1);

    // 3. Per-user cooldown blocks Sara immediately, while another user (Ali) can ask right away
    const saraSpam = makeGroupMsg({
      message_id: 2003,
      text: 'OpenGenerate Another quick question?',
      reply_to_message: autoFwd,
    });
    expect((await app.qa.handleGroupMessage(saraSpam)).status).toBe('rate_limited');

    // Advance clock past Sara's 30s cooldown -> Sara sends multi-turn follow-up replying directly to the BOT'S reply (no mention needed)!
    clock.advance(35);
    const followUp = makeGroupMsg({
      message_id: 2004,
      text: 'Was that measured under heavy reads?',
      reply_to_message: {
        message_id: botReply1Id,
        date: clock.now(),
        chat: { id: -100777888, type: 'supergroup', title: 'Tech Daily Comments' },
        from: { id: 999, is_bot: true, first_name: 'OpenGenerate' },
        text: groupSentMessages[0]!.text,
      } as Message,
    });
    const r2 = await app.qa.handleGroupMessage(followUp);
    expect(r2.status).toBe('queued');
    await app.tickJobs({ batchSize: 10 });
    expect(aiCallCount).toBe(2);
    // Multi-turn history contains Turn 1 user + assistant + Turn 2 user!
    expect(lastAiMessages.length).toBe(3);
    expect(lastAiMessages[0]?.content).toContain('How much did latency drop');
    expect(groupSentMessages).toHaveLength(2);
    expect(groupSentMessages[1]?.text).toContain('Follow-up Answer');

    // 4. Ordinary human-to-human reply & unaddressed replies are strictly ignored
    const humanChat = makeGroupMsg({
      message_id: 2005,
      from: { id: 5002, is_bot: false, first_name: 'Ali' },
      text: 'I totally agree with you Sara!',
      reply_to_message: q1,
    });
    expect((await app.qa.handleGroupMessage(humanChat)).reason).toBe('not_addressed_to_bot');

    const foreignFwdReply = makeGroupMsg({
      message_id: 2006,
      from: { id: 5002, is_bot: false, first_name: 'Ali' },
      text: 'What about this other channel?',
      reply_to_message: makeGroupMsg({
        message_id: 9999,
        forward_origin: {
          type: 'channel',
          date: clock.now(),
          chat: { id: -100999999, type: 'channel', title: 'Other Channel' },
          message_id: 7,
        },
        text: 'Unrelated post',
      }),
    });
    expect((await app.qa.handleGroupMessage(foreignFwdReply)).reason).toBe('not_addressed_to_bot');

    // 5. Telegram 429 retry: answer is saved BEFORE sendMessage, so retry sends saved answer with ZERO extra AI calls!
    tgSendMode = 'rate429';
    const q429 = makeGroupMsg({
      message_id: 2007,
      from: { id: 5002, is_bot: false, first_name: 'Ali' },
      text: '@opengenerate_bot Does this support Postgres too?',
      reply_to_message: autoFwd,
    });
    const r429 = await app.qa.handleGroupMessage(q429);
    expect(r429.status).toBe('queued');
    const tick429 = await app.tickJobs({ batchSize: 10 });
    expect(tick429.retried).toBe(1);
    expect(aiCallCount).toBe(3); // AI called once and saved
    const pendingRetry = await app.qaInteractions.getById(r429.interactionId!);
    expect(pendingRetry?.status).toBe('pending');
    expect(pendingRetry?.answerHtml).toContain('42%');

    // Advance past retry_after (13s) and restore Telegram OK -> delivers saved answer WITHOUT calling AI again!
    tgSendMode = 'ok';
    clock.advance(15);
    const tickRecovered = await app.tickJobs({ batchSize: 10 });
    expect(tickRecovered.completed).toBe(1);
    expect(aiCallCount).toBe(3); // Still 3 — zero double-billing!
    expect((await app.qaInteractions.getById(r429.interactionId!))?.status).toBe('answered');

    // 6. Untracked post fallback vs qaOnlyTrackedPosts
    const untrackedFwd = makeGroupMsg({
      message_id: 2090,
      is_automatic_forward: true,
      forward_origin: {
        type: 'channel',
        date: clock.now(),
        chat: { id: -100111, type: 'channel', title: 'Tech Daily' },
        message_id: 777, // Not in posts table
      },
      text: 'Manual announcement: livestream starts at 8 PM.',
    });
    const qUntracked = makeGroupMsg({
      message_id: 2091,
      from: { id: 5003, is_bot: false, first_name: 'Nima' },
      text: 'OpenGenerate What time is the livestream?',
      reply_to_message: untrackedFwd,
    });
    expect((await app.qa.handleGroupMessage(qUntracked)).status).toBe('queued');
    await app.tickJobs({ batchSize: 10 });
    expect(aiCallCount).toBe(4);

    // Switch to qaOnlyTrackedPosts: true -> untracked post is now ignored!
    await app.channels.updateContentConfig(10, channel.id, { qaOnlyTrackedPosts: true });
    const qUntrackedBlocked = makeGroupMsg({
      message_id: 2092,
      from: { id: 5004, is_bot: false, first_name: 'Reza' },
      text: 'OpenGenerate What time again?',
      reply_to_message: untrackedFwd,
    });
    expect((await app.qa.handleGroupMessage(qUntrackedBlocked)).reason).toBe('untracked_post');
    await app.channels.updateContentConfig(10, channel.id, { qaOnlyTrackedPosts: false });

    // 7. Unaddressed reply, global automation off, banned asker & 403/AI failure isolation
    await app.channels.updateContentConfig(10, channel.id, { qaTriggerMode: 'mention' });
    expect(
      (
        await app.qa.handleGroupMessage(
          makeGroupMsg({
            message_id: 2100,
            from: { id: 5005, is_bot: false, first_name: 'Mina' },
            text: 'Nice post',
            reply_to_message: autoFwd,
          }),
        )
      ).reason,
    ).toBe('not_addressed_to_bot');

    // Global automation OFF stops Q&A cleanly
    await app.platformSettings.setGlobalAutomation(1, false);
    expect(
      (
        await app.qa.handleGroupMessage(
          makeGroupMsg({
            message_id: 2101,
            from: { id: 5005, is_bot: false, first_name: 'Mina' },
            text: 'OpenGenerate Can you explain this?',
            reply_to_message: autoFwd,
          }),
        )
      ).reason,
    ).toBe('global_automation_disabled');
    await app.platformSettings.setGlobalAutomation(1, true);

    // Banned asker blocked
    await app.users.upsertFromTelegram({ id: 5006, firstName: 'Troll' });
    await app.userMgmt.banUser(1, 5006, 'Spam');
    expect(
      (
        await app.qa.handleGroupMessage(
          makeGroupMsg({
            message_id: 2102,
            from: { id: 5006, is_bot: false, first_name: 'Troll' },
            text: 'OpenGenerate Why?',
            reply_to_message: autoFwd,
          }),
        )
      ).reason,
    ).toBe('asker_banned');

    // Telegram 403 marks interaction failed cleanly without looping
    tgSendMode = 'forbidden403';
    const r403 = await app.qa.handleGroupMessage(
      makeGroupMsg({
        message_id: 2103,
        from: { id: 5007, is_bot: false, first_name: 'Omid' },
        text: 'OpenGenerate Will this fail gracefully?',
        reply_to_message: autoFwd,
      }),
    );
    expect(r403.status).toBe('queued');
    await app.tickJobs({ batchSize: 10 });
    expect((await app.qaInteractions.getById(r403.interactionId!))?.status).toBe('failed');
    tgSendMode = 'ok';

    // AI outage marks failed cleanly without crashing
    aiShouldFail = true;
    const rAiErr = await app.qa.handleGroupMessage(
      makeGroupMsg({
        message_id: 2104,
        from: { id: 5008, is_bot: false, first_name: 'Laleh' },
        text: 'OpenGenerate What if AI is down?',
        reply_to_message: autoFwd,
      }),
    );
    expect(rAiErr.status).toBe('queued');
    await app.tickJobs({ batchSize: 10 });
    expect((await app.qaInteractions.getById(rAiErr.interactionId!))?.status).toBe('failed');
    aiShouldFail = false;

    // 8. Discussion group permission diagnostics & Dry-Run Q&A test
    const grpOk = await app.qa.verifyDiscussionGroupAccess(10, channel.id);
    expect(grpOk.botInGroup).toBe(true);
    expect(grpOk.botIsAdmin).toBe(true);
    expect(grpOk.botCanSendMessages).toBe(true);
    expect(grpOk.error).toBeNull();

    groupBotStatus = 'restricted';
    const grpRestricted = await app.qa.verifyDiscussionGroupAccess(10, channel.id);
    expect(grpRestricted.botCanSendMessages).toBe(false);
    expect(grpRestricted.error).toContain('permission');

    // Reset provider circuit breaker after simulated 503 outage & run Dry-Run test
    await app.ai.resetProviderCircuit(1, prov.id);
    const beforeDryCount = groupSentMessages.length;
    const dry = await app.qa.testQaOnLatestPost(10, channel.id, 'Explain the latency improvement?');
    expect(dry.postTitle).toBe('SQLite Zero-Copy Release');
    expect(dry.answerHtml).toContain('42% lower latency');
    expect(groupSentMessages.length).toBe(beforeDryCount); // Dry-run NEVER posts to the group!

    // Dashboard stats reflect answered & failed counts
    const dash = await app.qa.getChannelQaDashboard(10, channel.id);
    expect(dash.stats24h.answered).toBe(4);
    expect(dash.stats24h.failed).toBe(2);

    // Direct prompt builder check
    const promptPreview = buildQaPrompt({
      channel,
      post: createdPost.post,
      sourceItem,
      fallbackPostText: null,
      history: [],
      question: 'Test?',
    });
    expect(promptPreview.systemPrompt).toContain('<post_context>');
    expect(promptPreview.messages[0]?.content).toContain('<user_question>Test?</user_question>');

    await db.close();
  });
});
