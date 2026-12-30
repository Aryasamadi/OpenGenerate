import {
  type ColumnDef,
  col,
  type IndexDef,
  index,
  type TableDef,
  table,
  uniqueIndex,
} from './schema-dsl.js';

/**
 * Structural migration steps. Only foldable operations are allowed so that the
 * current schema can always be derived from the migration history.
 */
export type MigrationStep =
  | { op: 'createTable'; table: TableDef }
  | { op: 'addColumn'; table: string; column: ColumnDef }
  | { op: 'createIndex'; table: string; index: IndexDef };

export interface Migration {
  /** Monotonic, never reused, never edited after release: `0001_initial`. */
  id: string;
  steps: MigrationStep[];
}

const createTable = (t: TableDef): MigrationStep => ({ op: 'createTable', table: t });

/**
 * RULE: released migrations are immutable. Define tables INLINE here (never import
 * a "current" definition), otherwise history silently changes.
 */
export const migrations: Migration[] = [
  {
    id: '0001_initial',
    steps: [
      createTable(
        table(
          'users',
          [
            col.integer('id').primaryKey(), // Telegram user id
            col.text('username'),
            col.text('first_name').notNull().default(''),
            col.text('last_name'),
            col.text('language_code'), // as reported by Telegram
            col.text('locale'), // chosen interface language; NULL until onboarding
            col.text('role').notNull().default('user'), // user | super_admin
            col.integer('is_banned').notNull().default(0),
            col.text('ban_reason'),
            col.integer('panel_chat_id'),
            col.integer('panel_message_id'),
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
            col.integer('last_seen_at').notNull(),
          ],
          [index('idx_users_role', ['role']), index('idx_users_created', ['created_at'])],
        ),
      ),
      createTable(
        table(
          'audit_log',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('actor_id'), // NULL = system
            col.text('action').notNull(),
            col.text('target_type'),
            col.text('target_id'),
            col.text('details'), // JSON
            col.integer('created_at').notNull(),
          ],
          [
            index('idx_audit_actor', ['actor_id', 'created_at']),
            index('idx_audit_target', ['target_type', 'target_id']),
            index('idx_audit_created', ['created_at']),
          ],
        ),
      ),
      createTable(
        table(
          'jobs',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.text('kind').notNull(),
            col.text('payload').notNull().default('{}'), // JSON
            col.text('status').notNull().default('queued'), // queued | running | done | dead
            col.integer('priority').notNull().default(100), // lower runs first
            col.integer('run_at').notNull(),
            col.integer('attempts').notNull().default(0),
            col.integer('max_attempts').notNull().default(5),
            col.integer('lease_until'),
            col.text('lease_token'),
            col.text('last_error'),
            col.text('idempotency_key'),
            col.text('concurrency_key'), // e.g. "channel:42" — limits parallelism per tenant
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
            col.integer('finished_at'),
          ],
          [
            index('idx_jobs_due', ['status', 'run_at', 'priority']),
            index('idx_jobs_lease', ['status', 'lease_until']),
            uniqueIndex('uq_jobs_idempotency', ['idempotency_key']),
            index('idx_jobs_concurrency', ['concurrency_key', 'status']),
          ],
        ),
      ),
      createTable(
        table(
          'kv',
          [
            col.text('key').primaryKey(),
            col.text('value').notNull(), // JSON
            col.integer('expires_at'),
          ],
          [index('idx_kv_expires', ['expires_at'])],
        ),
      ),
      createTable(
        table(
          'processed_updates',
          [col.integer('update_id').primaryKey(), col.integer('created_at').notNull()],
          [index('idx_processed_updates_created', ['created_at'])],
        ),
      ),
      createTable(
        table('settings', [
          col.text('key').primaryKey(),
          col.text('value').notNull(), // JSON
          col.integer('updated_at').notNull(),
          col.integer('updated_by'),
        ]),
      ),
    ],
  },
  {
    id: '0002_phase1_identity_support_i18n',
    steps: [
      { op: 'createIndex', table: 'users', index: index('idx_users_username', ['username']) },
      {
        op: 'createIndex',
        table: 'users',
        index: index('idx_users_banned', ['is_banned', 'updated_at']),
      },
      createTable(
        table(
          'ui_text_overrides',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.text('locale').notNull(), // en | fa
            col.text('text_key').notNull(),
            col.text('value').notNull(),
            col.integer('updated_at').notNull(),
            col.integer('updated_by'),
          ],
          [
            uniqueIndex('uq_ui_text_locale_key', ['locale', 'text_key']),
            index('idx_ui_text_locale', ['locale']),
          ],
        ),
      ),
      createTable(
        table(
          'support_tickets',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('user_id').notNull(),
            col.text('subject').notNull(),
            col.text('status').notNull().default('open'), // open | answered | closed
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
            col.integer('closed_at'),
            col.integer('closed_by'),
          ],
          [
            index('idx_tickets_user', ['user_id', 'updated_at']),
            index('idx_tickets_status', ['status', 'updated_at']),
          ],
        ),
      ),
      createTable(
        table(
          'support_messages',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('ticket_id').notNull(),
            col.integer('sender_id').notNull(),
            col.text('sender_role').notNull(), // user | admin
            col.text('body').notNull(),
            col.integer('created_at').notNull(),
          ],
          [index('idx_ticket_msgs_ticket', ['ticket_id', 'id'])],
        ),
      ),
      createTable(
        table(
          'mandatory_channels',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.text('chat_id').notNull(), // numeric -100... or @username
            col.text('title').notNull(),
            col.text('invite_url').notNull(),
            col.text('locale_scope').notNull().default('all'), // all | en | fa
            col.integer('is_active').notNull().default(1),
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
            col.integer('created_by'),
          ],
          [
            uniqueIndex('uq_mandatory_chat_locale', ['chat_id', 'locale_scope']),
            index('idx_mandatory_active', ['is_active', 'locale_scope']),
          ],
        ),
      ),
    ],
  },
  {
    id: '0003_phase2_monetization_wallet_referrals',
    steps: [
      { op: 'addColumn', table: 'users', column: col.text('referral_code').build() },
      { op: 'addColumn', table: 'users', column: col.integer('referred_by').build() },
      {
        op: 'createIndex',
        table: 'users',
        index: uniqueIndex('uq_users_referral_code', ['referral_code']),
      },
      {
        op: 'createIndex',
        table: 'users',
        index: index('idx_users_referred_by', ['referred_by']),
      },
      createTable(
        table(
          'plans',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.text('slug').notNull().unique(),
            col.text('name_en').notNull(),
            col.text('name_fa').notNull(),
            col.text('description_en').notNull().default(''),
            col.text('description_fa').notNull().default(''),
            col.integer('price_stars').notNull().default(0),
            col.integer('duration_days').notNull().default(30),
            col.integer('max_channels').notNull().default(1),
            col.integer('max_sources_per_channel').notNull().default(3),
            col.integer('daily_ai_requests').notNull().default(20),
            col.integer('daily_posts').notNull().default(10),
            col.integer('allow_private_ai').notNull().default(0),
            col.integer('allow_discussion_qa').notNull().default(0),
            col.integer('sort_order').notNull().default(100),
            col.integer('is_active').notNull().default(1),
            col.integer('is_default').notNull().default(0),
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
          ],
          [index('idx_plans_active_sort', ['is_active', 'sort_order'])],
        ),
      ),
      createTable(
        table(
          'subscriptions',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('user_id').notNull(),
            col.integer('plan_id').notNull(),
            col.text('status').notNull().default('active'), // active | expired | cancelled | refunded
            col.integer('started_at').notNull(),
            col.integer('expires_at'), // NULL = lifetime / free
            col.integer('order_id'),
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
          ],
          [
            index('idx_subs_user_status', ['user_id', 'status', 'expires_at']),
            index('idx_subs_order', ['order_id']),
          ],
        ),
      ),
      createTable(
        table(
          'usage_counters',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('user_id').notNull(),
            col.text('metric').notNull(), // ai_requests | posts_published | qa_answers
            col.text('period_key').notNull(), // YYYY-MM-DD (UTC)
            col.integer('used').notNull().default(0),
            col.integer('updated_at').notNull(),
          ],
          [uniqueIndex('uq_usage_user_metric_period', ['user_id', 'metric', 'period_key'])],
        ),
      ),
      createTable(
        table(
          'wallet_ledger',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('user_id').notNull(),
            col.integer('seq').notNull(),
            col.integer('delta').notNull(),
            col.integer('balance_after').notNull(),
            col.text('kind').notNull(), // topup | purchase | refund | referral_reward | admin_adjust | receipt_credit
            col.text('ref_type'),
            col.text('ref_id'),
            col.text('note'),
            col.text('idempotency_key').notNull().unique(),
            col.integer('created_at').notNull(),
          ],
          [
            uniqueIndex('uq_wallet_user_seq', ['user_id', 'seq']),
            index('idx_wallet_user_created', ['user_id', 'created_at']),
          ],
        ),
      ),
      createTable(
        table(
          'promo_codes',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.text('code').notNull().unique(), // UPPERCASE
            col.text('discount_type').notNull(), // percent | fixed
            col.integer('discount_value').notNull(),
            col.integer('plan_id'), // NULL = all plans
            col.integer('max_uses'), // NULL = unlimited
            col.integer('used_count').notNull().default(0),
            col.integer('max_uses_per_user').notNull().default(1),
            col.integer('expires_at'),
            col.integer('is_active').notNull().default(1),
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
            col.integer('created_by'),
          ],
          [index('idx_promo_active', ['is_active', 'expires_at'])],
        ),
      ),
      createTable(
        table(
          'promo_redemptions',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('promo_id').notNull(),
            col.integer('user_id').notNull(),
            col.integer('order_id').notNull().unique(),
            col.integer('discount_amount').notNull(),
            col.integer('created_at').notNull(),
          ],
          [index('idx_promo_redemptions_user', ['promo_id', 'user_id'])],
        ),
      ),
      createTable(
        table(
          'payment_orders',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('user_id').notNull(),
            col.text('kind').notNull(), // plan_purchase | wallet_topup
            col.text('method').notNull(), // stars | wallet | manual_receipt
            col.integer('plan_id'),
            col.integer('promo_code_id'),
            col.integer('original_amount').notNull(),
            col.integer('discount_amount').notNull().default(0),
            col.integer('final_amount').notNull(),
            col.text('currency').notNull().default('XTR'),
            col.text('status').notNull().default('pending'), // pending | paid | refunded | cancelled
            col.text('invoice_payload').notNull().unique(),
            col.text('telegram_payment_charge_id').unique(),
            col.text('provider_payment_charge_id'),
            col.integer('paid_at'),
            col.integer('refunded_at'),
            col.integer('refunded_by'),
            col.text('refund_destination'), // wallet | stars
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
          ],
          [
            index('idx_orders_user', ['user_id', 'created_at']),
            index('idx_orders_status', ['status', 'created_at']),
          ],
        ),
      ),
      createTable(
        table(
          'payment_receipts',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('user_id').notNull(),
            col.integer('plan_id'), // NULL = wallet credit top-up
            col.integer('promo_code_id'),
            col.integer('amount').notNull(),
            col.text('file_id'),
            col.text('reference_text').notNull(),
            col.text('status').notNull().default('pending'), // pending | approved | rejected
            col.integer('reviewed_by'),
            col.text('review_note'),
            col.integer('reviewed_at'),
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
          ],
          [
            index('idx_receipts_user', ['user_id', 'created_at']),
            index('idx_receipts_status', ['status', 'created_at']),
          ],
        ),
      ),
      createTable(
        table(
          'referral_rewards',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('referrer_id').notNull(),
            col.integer('referred_user_id').notNull().unique(),
            col.integer('order_id'),
            col.integer('reward_amount').notNull(),
            col.integer('created_at').notNull(),
          ],
          [index('idx_ref_rewards_referrer', ['referrer_id', 'created_at'])],
        ),
      ),
    ],
  },
  {
    id: '0004_phase3_channels_ownership',
    steps: [
      createTable(
        table(
          'channels',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('telegram_chat_id').notNull().unique(),
            col.integer('owner_user_id').notNull(),
            col.text('title').notNull(),
            col.text('username'),
            col.integer('linked_chat_id'),
            col.text('status').notNull().default('active'), // active | paused | permissions_error | archived
            col.integer('bot_can_post').notNull().default(0),
            col.integer('bot_can_edit').notNull().default(0),
            col.integer('bot_can_delete').notNull().default(0),
            col.text('permission_error'),
            col.integer('permissions_checked_at'),
            col.text('language').notNull().default('fa'),
            col.text('timezone').notNull().default('UTC'),
            col.text('publish_mode').notNull().default('manual'), // auto | manual
            col.integer('quiet_hours_start'), // 0..23 local hour
            col.integer('quiet_hours_end'), // 0..23 local hour
            col.text('content_config').notNull().default('{}'), // JSON
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
          ],
          [
            index('idx_channels_owner_status', ['owner_user_id', 'status']),
            index('idx_channels_linked_chat', ['linked_chat_id']),
            index('idx_channels_status', ['status', 'updated_at']),
          ],
        ),
      ),
      createTable(
        table(
          'channel_tokens',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('channel_id').notNull(),
            col.text('kind').notNull(), // transfer | recovery
            col.text('token_hash').notNull().unique(), // SHA-256 hex (plaintext never stored)
            col.integer('issued_by').notNull(),
            col.integer('target_user_id'), // optional recipient lock
            col.integer('expires_at').notNull(),
            col.integer('consumed_at'),
            col.integer('consumed_by'),
            col.integer('revoked_at'),
            col.integer('created_at').notNull(),
          ],
          [
            index('idx_channel_tokens_channel', ['channel_id', 'kind']),
            index('idx_channel_tokens_expires', ['expires_at']),
          ],
        ),
      ),
    ],
  },
  {
    id: '0005_phase4_content_sources_items',
    steps: [
      createTable(
        table(
          'sources',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('channel_id').notNull(),
            col.text('name').notNull(),
            col.text('kind').notNull(), // rss | api | sitemap | html
            col.text('url').notNull(),
            col.text('config').notNull().default('{}'), // JSON SourceConfig
            col.text('credentials_enc'), // AES-256-GCM SecretBox envelope with AAD `channel:<id>`
            col.integer('is_active').notNull().default(1),
            col.integer('poll_interval_sec').notNull().default(900),
            col.text('etag'),
            col.text('last_modified'),
            col.integer('last_polled_at'),
            col.integer('next_poll_at').notNull(),
            col.integer('consecutive_errors').notNull().default(0),
            col.text('last_error'),
            col.integer('last_item_count').notNull().default(0),
            col.integer('total_items_discovered').notNull().default(0),
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
          ],
          [
            index('idx_sources_channel', ['channel_id', 'is_active']),
            index('idx_sources_due', ['is_active', 'next_poll_at']),
          ],
        ),
      ),
      createTable(
        table(
          'content_items',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('channel_id').notNull(),
            col.integer('source_id').notNull(),
            col.text('external_id'),
            col.text('canonical_url'),
            col.text('dedupe_hash').notNull(),
            col.text('content_hash'),
            col.text('status').notNull().default('discovered'), // discovered | processing | pending_review | scheduled | published | rejected | failed | duplicate
            col.text('title').notNull(),
            col.text('body_text').notNull().default(''),
            col.text('summary'),
            col.text('author'),
            col.integer('published_at'),
            col.text('media_urls').notNull().default('[]'), // JSON MediaAttachment[]
            col.text('raw_meta').notNull().default('{}'), // JSON { tags, ... }
            col.integer('discovered_at').notNull(),
            col.integer('updated_at').notNull(),
          ],
          [
            uniqueIndex('uq_items_channel_dedupe', ['channel_id', 'dedupe_hash']),
            index('idx_items_channel_content_hash', ['channel_id', 'content_hash']),
            index('idx_items_channel_status', ['channel_id', 'status', 'discovered_at']),
            index('idx_items_source_discovered', ['source_id', 'discovered_at']),
          ],
        ),
      ),
    ],
  },
  {
    id: '0006_phase5_ai_infrastructure',
    steps: [
      createTable(
        table(
          'ai_providers',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.text('scope').notNull().default('public'), // public | channel
            col.integer('channel_id'), // NULL for public; channel.id for BYOK private
            col.text('name').notNull(),
            col.text('adapter').notNull(), // openai_compat | anthropic | gemini
            col.text('base_url').notNull(),
            col.text('api_key_enc'), // AES-256-GCM SecretBox envelope with scoped AAD
            col.text('extra_headers_enc'), // Optional encrypted extra headers JSON
            col.integer('priority').notNull().default(100), // lower runs first
            col.integer('is_active').notNull().default(1),
            col.integer('timeout_ms').notNull().default(30000),
            col.integer('max_retries').notNull().default(1),
            col.integer('consecutive_failures').notNull().default(0),
            col.integer('circuit_open_until'),
            col.text('last_error'),
            col.integer('last_latency_ms'),
            col.integer('last_success_at'),
            col.integer('last_failure_at'),
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
          ],
          [
            index('idx_ai_providers_scope_active', [
              'scope',
              'channel_id',
              'is_active',
              'priority',
            ]),
          ],
        ),
      ),
      createTable(
        table(
          'ai_models',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('provider_id').notNull(),
            col.text('model_id').notNull(),
            col.text('display_name').notNull(),
            col.text('role').notNull().default('default'), // default | fast | quality | qa
            col.integer('priority').notNull().default(100),
            col.integer('is_active').notNull().default(1),
            col.integer('context_window'),
            col.integer('max_output_tokens').notNull().default(2048),
            col.integer('input_cents_per_1m').notNull().default(0),
            col.integer('output_cents_per_1m').notNull().default(0),
            col.integer('supports_json').notNull().default(1),
            col.integer('consecutive_failures').notNull().default(0),
            col.text('last_error'),
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
          ],
          [
            uniqueIndex('uq_ai_models_provider_model', ['provider_id', 'model_id']),
            index('idx_ai_models_provider_active', ['provider_id', 'is_active', 'priority']),
          ],
        ),
      ),
      createTable(
        table(
          'ai_usage_logs',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('provider_id').notNull(),
            col.text('model_id').notNull(),
            col.integer('channel_id'),
            col.integer('user_id'),
            col.text('operation').notNull(), // test | process | summarize | classify | qa
            col.text('status').notNull(), // ok | error | invalid_output | timeout
            col.integer('prompt_tokens').notNull().default(0),
            col.integer('completion_tokens').notNull().default(0),
            col.integer('estimated_cost_micros').notNull().default(0),
            col.integer('latency_ms').notNull().default(0),
            col.text('error_message'),
            col.integer('created_at').notNull(),
          ],
          [
            index('idx_ai_usage_created', ['created_at']),
            index('idx_ai_usage_provider', ['provider_id', 'created_at']),
            index('idx_ai_usage_channel', ['channel_id', 'created_at']),
          ],
        ),
      ),
    ],
  },
  {
    id: '0007_phase6_processing_publishing',
    steps: [
      createTable(
        table(
          'posts',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('channel_id').notNull(),
            col.integer('content_item_id').notNull(),
            col.text('status').notNull().default('pending_review'), // pending_review | approved | scheduled | publishing | published | uncertain | rejected | deleted | failed
            col.text('title').notNull(),
            col.text('body_html').notNull(),
            col.text('summary'),
            col.text('category'),
            col.text('hashtags').notNull().default('[]'), // JSON string[]
            col.integer('relevance_score').notNull().default(0),
            col.integer('is_ad').notNull().default(0),
            col.text('ad_reason'),
            col.text('media_type'), // photo | video | NULL
            col.text('media_url'),
            col.text('source_url'),
            col.text('rendered_html').notNull(),
            col.integer('scheduled_for'),
            col.integer('published_at'),
            col.integer('telegram_message_id'),
            col.integer('publish_attempts').notNull().default(0),
            col.text('last_error'),
            col.integer('ai_provider_id'),
            col.text('ai_model_id'),
            col.integer('reviewed_by'),
            col.integer('reviewed_at'),
            col.text('previous_status'),
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
          ],
          [
            uniqueIndex('uq_posts_channel_item', ['channel_id', 'content_item_id']),
            index('idx_posts_channel_status', ['channel_id', 'status', 'created_at']),
            index('idx_posts_due_publish', ['status', 'scheduled_for']),
            index('idx_posts_channel_tg_msg', ['channel_id', 'telegram_message_id']),
          ],
        ),
      ),
    ],
  },
  {
    id: '0008_phase7_discussion_qa',
    steps: [
      createTable(
        table(
          'qa_interactions',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('channel_id').notNull(),
            col.integer('discussion_chat_id').notNull(),
            col.integer('thread_root_msg_id').notNull(),
            col.integer('channel_message_id'),
            col.integer('post_id'),
            col.integer('asker_user_id').notNull(),
            col.text('asker_name'),
            col.integer('question_message_id').notNull(),
            col.text('question_text').notNull(),
            col.text('fallback_post_text'),
            col.integer('bot_reply_message_id'),
            col.text('answer_html'),
            col.text('status').notNull().default('pending'), // pending | processing | answered | failed | quota_exceeded | skipped
            col.integer('ai_provider_id'),
            col.text('ai_model_id'),
            col.integer('latency_ms').notNull().default(0),
            col.text('error_message'),
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
          ],
          [
            uniqueIndex('uq_qa_chat_question', ['discussion_chat_id', 'question_message_id']),
            index('idx_qa_channel_created', ['channel_id', 'created_at']),
            index('idx_qa_bot_reply', ['discussion_chat_id', 'bot_reply_message_id']),
            index('idx_qa_thread', ['discussion_chat_id', 'thread_root_msg_id', 'id']),
            index('idx_qa_created', ['created_at']),
          ],
        ),
      ),
    ],
  },
  {
    id: '0009_phase8_broadcasts_ops',
    steps: [
      createTable(
        table(
          'broadcasts',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.integer('created_by').notNull(),
            col.text('target_audience').notNull().default('all'), // all | channel_admins | locale_fa | locale_en | active_subs
            col.text('body_html').notNull(),
            col.text('status').notNull().default('draft'), // draft | queued | running | completed | cancelled | failed
            col.integer('total_recipients').notNull().default(0),
            col.integer('sent_count').notNull().default(0),
            col.integer('blocked_count').notNull().default(0),
            col.integer('failed_count').notNull().default(0),
            col.integer('last_cursor_user_id').notNull().default(0),
            col.text('last_error'),
            col.integer('started_at'),
            col.integer('finished_at'),
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
          ],
          [
            index('idx_broadcasts_status_created', ['status', 'created_at']),
            index('idx_broadcasts_created', ['created_at']),
          ],
        ),
      ),
    ],
  },
  {
    id: '0010_ux_redesign_deeplinks_onboarding',
    steps: [
      {
        op: 'addColumn',
        table: 'users',
        column: col.integer('panel_initialized').notNull().default(0).build(),
      },
      {
        op: 'addColumn',
        table: 'users',
        column: col.integer('free_plan_claimed').notNull().default(0).build(),
      },
      createTable(
        table(
          'article_links',
          [
            col.integer('id').primaryKey({ autoIncrement: true }),
            col.text('token').notNull().unique(), // 128-bit opaque base64url token (never exposes DB IDs)
            col.integer('post_id').notNull().unique(), // 1:1 with published post — prevents duplicates
            col.integer('channel_id').notNull(),
            col.integer('telegram_chat_id').notNull(),
            col.integer('telegram_message_id').notNull(),
            col.text('channel_username_snapshot'), // snapshot from Telegram API; live username preferred when available
            col.text('title').notNull(),
            col.text('full_body_html').notNull(),
            col.text('source_url'),
            col.text('media_type'), // photo | video | NULL
            col.text('media_url'),
            col.integer('is_public_channel').notNull().default(0),
            col.integer('expires_at'), // NULL = no expiry
            col.integer('is_active').notNull().default(1),
            col.integer('views_count').notNull().default(0),
            col.integer('created_at').notNull(),
            col.integer('updated_at').notNull(),
          ],
          [
            index('idx_article_links_channel', ['channel_id', 'created_at']),
            index('idx_article_links_expires', ['expires_at']),
          ],
        ),
      ),
    ],
  },
  {
    id: '0011_rich_deep_article',
    steps: [
      {
        op: 'addColumn',
        table: 'posts',
        column: col.text('deep_article_html').build(),
      },
    ],
  },
];

/** Fold migrations into the current schema. Throws on inconsistent history. */
export function foldSchema(list: readonly Migration[] = migrations): TableDef[] {
  const tables = new Map<string, TableDef>();
  const seen = new Set<string>();
  for (const m of list) {
    if (seen.has(m.id)) throw new Error(`Duplicate migration id ${m.id}`);
    seen.add(m.id);
    for (const step of m.steps) {
      switch (step.op) {
        case 'createTable': {
          if (tables.has(step.table.name))
            throw new Error(`${m.id}: table ${step.table.name} exists`);
          tables.set(step.table.name, structuredCopy(step.table));
          break;
        }
        case 'addColumn': {
          const t = mustGet(tables, step.table, m.id);
          if (t.columns.some((c) => c.name === step.column.name)) {
            throw new Error(`${m.id}: column ${step.table}.${step.column.name} exists`);
          }
          if (step.column.notNull && step.column.default === undefined) {
            throw new Error(`${m.id}: added NOT NULL column needs a default`);
          }
          t.columns.push({ ...step.column });
          break;
        }
        case 'createIndex': {
          const t = mustGet(tables, step.table, m.id);
          t.indexes.push({ ...step.index, columns: [...step.index.columns] });
          break;
        }
      }
    }
  }
  return [...tables.values()];
}

function mustGet(tables: Map<string, TableDef>, name: string, id: string): TableDef {
  const t = tables.get(name);
  if (!t) throw new Error(`${id}: unknown table ${name}`);
  return t;
}

function structuredCopy(t: TableDef): TableDef {
  return {
    name: t.name,
    columns: t.columns.map((c) => ({ ...c })),
    indexes: t.indexes.map((i) => ({ ...i, columns: [...i.columns] })),
  };
}
