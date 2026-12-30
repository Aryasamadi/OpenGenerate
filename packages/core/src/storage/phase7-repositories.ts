import type { Clock, SqlDriver } from '../ports.js';
import { normalizePage, type PageResult } from './repositories.js';

export type QaInteractionStatus =
  'pending' | 'processing' | 'answered' | 'failed' | 'quota_exceeded' | 'skipped';

export interface QaInteraction {
  id: number;
  channelId: number;
  discussionChatId: number;
  threadRootMsgId: number;
  channelMessageId: number | null;
  postId: number | null;
  askerUserId: number;
  askerName: string | null;
  questionMessageId: number;
  questionText: string;
  fallbackPostText: string | null;
  botReplyMessageId: number | null;
  answerHtml: string | null;
  status: QaInteractionStatus;
  aiProviderId: number | null;
  aiModelId: string | null;
  latencyMs: number;
  errorMessage: string | null;
  createdAt: number;
  updatedAt: number;
}

interface QaInteractionRow {
  id: number;
  channel_id: number;
  discussion_chat_id: number;
  thread_root_msg_id: number;
  channel_message_id: number | null;
  post_id: number | null;
  asker_user_id: number;
  asker_name: string | null;
  question_message_id: number;
  question_text: string;
  fallback_post_text: string | null;
  bot_reply_message_id: number | null;
  answer_html: string | null;
  status: QaInteractionStatus;
  ai_provider_id: number | null;
  ai_model_id: string | null;
  latency_ms: number;
  error_message: string | null;
  created_at: number;
  updated_at: number;
}

function toInteraction(r: QaInteractionRow): QaInteraction {
  return {
    id: Number(r.id),
    channelId: Number(r.channel_id),
    discussionChatId: Number(r.discussion_chat_id),
    threadRootMsgId: Number(r.thread_root_msg_id),
    channelMessageId: r.channel_message_id === null ? null : Number(r.channel_message_id),
    postId: r.post_id === null ? null : Number(r.post_id),
    askerUserId: Number(r.asker_user_id),
    askerName: r.asker_name,
    questionMessageId: Number(r.question_message_id),
    questionText: r.question_text,
    fallbackPostText: r.fallback_post_text,
    botReplyMessageId: r.bot_reply_message_id === null ? null : Number(r.bot_reply_message_id),
    answerHtml: r.answer_html,
    status: r.status,
    aiProviderId: r.ai_provider_id === null ? null : Number(r.ai_provider_id),
    aiModelId: r.ai_model_id,
    latencyMs: Number(r.latency_ms),
    errorMessage: r.error_message,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

export interface CreateQaInteractionInput {
  channelId: number;
  discussionChatId: number;
  threadRootMsgId: number;
  channelMessageId: number | null;
  postId: number | null;
  askerUserId: number;
  askerName: string | null;
  questionMessageId: number;
  questionText: string;
  fallbackPostText: string | null;
}

export interface QaChannelStats {
  total: number;
  answered: number;
  failed: number;
  quotaExceeded: number;
  avgLatencyMs: number;
}

export class QaInteractionRepository {
  constructor(
    private readonly db: SqlDriver,
    private readonly clock: Clock,
  ) {}

  /**
   * Single-statement atomic insert deduplicated by (discussion_chat_id, question_message_id).
   * Prevents duplicate Q&A replies even if the same Telegram message update arrives concurrently.
   */
  async createPendingIfAbsent(
    input: CreateQaInteractionInput,
  ): Promise<{ created: boolean; interaction: QaInteraction }> {
    const now = this.clock.now();
    const res = await this.db.run(
      `INSERT INTO qa_interactions (
         channel_id, discussion_chat_id, thread_root_msg_id, channel_message_id, post_id,
         asker_user_id, asker_name, question_message_id, question_text, fallback_post_text,
         status, latency_ms, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?)
       ON CONFLICT (discussion_chat_id, question_message_id) DO NOTHING
       RETURNING *`,
      [
        input.channelId,
        input.discussionChatId,
        input.threadRootMsgId,
        input.channelMessageId,
        input.postId,
        input.askerUserId,
        input.askerName ? input.askerName.slice(0, 80) : null,
        input.questionMessageId,
        input.questionText.slice(0, 1200),
        input.fallbackPostText ? input.fallbackPostText.slice(0, 4000) : null,
        now,
        now,
      ],
    );
    if (res.rows[0]) {
      return {
        created: true,
        interaction: toInteraction(res.rows[0] as unknown as QaInteractionRow),
      };
    }
    const existing = await this.db.get<QaInteractionRow>(
      'SELECT * FROM qa_interactions WHERE discussion_chat_id = ? AND question_message_id = ?',
      [input.discussionChatId, input.questionMessageId],
    );
    return { created: false, interaction: toInteraction(existing!) };
  }

  async getById(id: number): Promise<QaInteraction | null> {
    const row = await this.db.get<QaInteractionRow>('SELECT * FROM qa_interactions WHERE id = ?', [
      id,
    ]);
    return row ? toInteraction(row) : null;
  }

  /** Lookup a previous Q&A interaction by the bot's reply message ID (for multi-turn follow-ups). */
  async getByBotReplyMessage(
    discussionChatId: number,
    botReplyMessageId: number,
  ): Promise<QaInteraction | null> {
    const row = await this.db.get<QaInteractionRow>(
      `SELECT * FROM qa_interactions
        WHERE discussion_chat_id = ? AND bot_reply_message_id = ?
        ORDER BY id DESC LIMIT 1`,
      [discussionChatId, botReplyMessageId],
    );
    return row ? toInteraction(row) : null;
  }

  /** Return up to `limit` most recent answered turns in this discussion thread (oldest-first). */
  async listRecentAnsweredInThread(
    discussionChatId: number,
    threadRootMsgId: number,
    excludeId: number,
    limit = 3,
  ): Promise<QaInteraction[]> {
    const rows = await this.db.all<QaInteractionRow>(
      `SELECT * FROM qa_interactions
        WHERE discussion_chat_id = ?
          AND thread_root_msg_id = ?
          AND status = 'answered'
          AND answer_html IS NOT NULL
          AND id <> ?
        ORDER BY id DESC
        LIMIT ?`,
      [discussionChatId, threadRootMsgId, excludeId, limit],
    );
    return rows.reverse().map(toInteraction);
  }

  /**
   * Single-statement atomic claim before calling AI or Telegram.
   * Safe across SQLite, PostgreSQL 16, and Telegram Serverless without transactions.
   */
  async claimForProcessing(id: number): Promise<QaInteraction | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE qa_interactions
          SET status = 'processing',
              updated_at = ?
        WHERE id = ? AND status = 'pending'
        RETURNING *`,
      [now, id],
    );
    return res.rows[0] ? toInteraction(res.rows[0] as unknown as QaInteractionRow) : null;
  }

  /**
   * Persist the sanitized AI answer BEFORE sending the Telegram reply so a 429 retry
   * can deliver the already-generated answer without re-calling AI or double-charging quota.
   */
  async saveGeneratedAnswer(
    id: number,
    data: {
      answerHtml: string;
      aiProviderId: number;
      aiModelId: string;
      latencyMs: number;
    },
  ): Promise<QaInteraction | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE qa_interactions
          SET answer_html = ?,
              ai_provider_id = ?,
              ai_model_id = ?,
              latency_ms = ?,
              updated_at = ?
        WHERE id = ?
        RETURNING *`,
      [
        data.answerHtml,
        data.aiProviderId,
        data.aiModelId,
        Math.max(0, Math.round(data.latencyMs)),
        now,
        id,
      ],
    );
    return res.rows[0] ? toInteraction(res.rows[0] as unknown as QaInteractionRow) : null;
  }

  async markAnswered(id: number, botReplyMessageId: number): Promise<QaInteraction | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE qa_interactions
          SET status = 'answered',
              bot_reply_message_id = ?,
              error_message = NULL,
              updated_at = ?
        WHERE id = ?
        RETURNING *`,
      [botReplyMessageId, now, id],
    );
    return res.rows[0] ? toInteraction(res.rows[0] as unknown as QaInteractionRow) : null;
  }

  /** Return to `pending` so a scheduled retry (e.g. Telegram 429) can re-claim and deliver. */
  async markPendingForRetry(id: number, errorMessage: string): Promise<QaInteraction | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE qa_interactions
          SET status = 'pending',
              error_message = ?,
              updated_at = ?
        WHERE id = ?
        RETURNING *`,
      [errorMessage.slice(0, 400), now, id],
    );
    return res.rows[0] ? toInteraction(res.rows[0] as unknown as QaInteractionRow) : null;
  }

  async markTerminalStatus(
    id: number,
    status: 'failed' | 'quota_exceeded' | 'skipped',
    errorMessage: string | null = null,
  ): Promise<QaInteraction | null> {
    const now = this.clock.now();
    const res = await this.db.run(
      `UPDATE qa_interactions
          SET status = ?,
              error_message = ?,
              updated_at = ?
        WHERE id = ?
        RETURNING *`,
      [status, errorMessage ? errorMessage.slice(0, 400) : null, now, id],
    );
    return res.rows[0] ? toInteraction(res.rows[0] as unknown as QaInteractionRow) : null;
  }

  async listByChannel(
    channelId: number,
    page = 1,
    pageSize = 6,
  ): Promise<PageResult<QaInteraction>> {
    const countRow = await this.db.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM qa_interactions WHERE channel_id = ?',
      [channelId],
    );
    const total = Number(countRow?.n ?? 0);
    const norm = normalizePage(page, total, pageSize);
    const rows = await this.db.all<QaInteractionRow>(
      `SELECT * FROM qa_interactions
        WHERE channel_id = ?
        ORDER BY created_at DESC, id DESC
        LIMIT ? OFFSET ?`,
      [channelId, pageSize, norm.offset],
    );
    return {
      items: rows.map(toInteraction),
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    };
  }

  async summarizeChannel(channelId: number, sinceSeconds: number): Promise<QaChannelStats> {
    const cutoff = this.clock.now() - sinceSeconds;
    const rows = await this.db.all<{
      status: QaInteractionStatus;
      n: number;
      sum_lat: number | null;
    }>(
      `SELECT status, COUNT(*) AS n, SUM(latency_ms) AS sum_lat
         FROM qa_interactions
        WHERE channel_id = ? AND created_at >= ?
        GROUP BY status`,
      [channelId, cutoff],
    );
    let total = 0;
    let answered = 0;
    let failed = 0;
    let quotaExceeded = 0;
    let answeredLatencySum = 0;
    for (const r of rows) {
      const n = Number(r.n);
      total += n;
      if (r.status === 'answered') {
        answered += n;
        answeredLatencySum += Number(r.sum_lat ?? 0);
      } else if (r.status === 'failed') {
        failed += n;
      } else if (r.status === 'quota_exceeded') {
        quotaExceeded += n;
      }
    }
    return {
      total,
      answered,
      failed,
      quotaExceeded,
      avgLatencyMs: answered > 0 ? Math.round(answeredLatencySum / answered) : 0,
    };
  }

  async pruneOlderThan(retentionSeconds = 90 * 86_400): Promise<number> {
    const cutoff = this.clock.now() - retentionSeconds;
    const res = await this.db.run('DELETE FROM qa_interactions WHERE created_at < ?', [cutoff]);
    return res.rowsAffected;
  }
}
