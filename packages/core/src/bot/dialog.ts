import type { AiAdapterKind, AiProviderScope } from '../ai/types.js';
import type { Locale, MessageKey } from '../i18n/index.js';
import type { SourceKind } from '../ingestion/types.js';
import type { KvStore } from '../ports.js';
import type { LocaleScope } from '../storage/phase1-repositories.js';
import type { BroadcastAudience } from '../storage/phase8-repositories.js';

export type DialogState =
  | { kind: 'support_subject' }
  | { kind: 'support_body'; subject: string }
  | { kind: 'support_reply'; ticketId: number }
  | { kind: 'billing_promo'; planId: number }
  | { kind: 'billing_topup_custom' }
  | { kind: 'billing_receipt_submit'; planId: number | null; promoCode: string | null }
  | { kind: 'channel_register' }
  | { kind: 'channel_claim_token' }
  | { kind: 'channel_recover_creator' }
  | { kind: 'channel_edit_tz'; channelId: number }
  | { kind: 'channel_edit_lang'; channelId: number }
  | { kind: 'channel_edit_style'; channelId: number }
  | { kind: 'channel_edit_quiet'; channelId: number }
  | { kind: 'channel_edit_topics'; channelId: number }
  | { kind: 'channel_edit_signature'; channelId: number }
  | { kind: 'channel_edit_prompt'; channelId: number }
  | { kind: 'source_add_url'; channelId: number; sourceKind: SourceKind }
  | { kind: 'source_edit_config'; sourceId: number }
  | { kind: 'source_edit_creds'; sourceId: number }
  | {
      kind: 'ai_direct_baseurl';
      scope: AiProviderScope;
      channelId: number | null;
      adapter?: AiAdapterKind;
    }
  | {
      kind: 'ai_add_baseurl';
      scope: AiProviderScope;
      channelId: number | null;
      adapter: AiAdapterKind;
    }
  | {
      kind: 'ai_add_apikey';
      scope: AiProviderScope;
      channelId: number | null;
      adapter: AiAdapterKind;
      name: string;
      baseUrl: string;
    }
  | { kind: 'ai_edit_name'; providerId: number }
  | { kind: 'ai_edit_baseurl'; providerId: number }
  | { kind: 'ai_edit_key'; providerId: number }
  | { kind: 'ai_model_search'; providerId: number }
  | { kind: 'ai_model_manual'; providerId: number }
  | { kind: 'post_edit_body'; postId: number }
  | { kind: 'channel_edit_qa_prompt'; channelId: number }
  | { kind: 'qa_test_question'; channelId: number }
  | { kind: 'admin_user_search' }
  | { kind: 'admin_ban_reason'; targetUserId: number }
  | { kind: 'admin_wallet_adjust'; targetUserId: number }
  | { kind: 'admin_ticket_reply'; ticketId: number }
  | { kind: 'admin_mship_input'; localeScope: LocaleScope }
  | { kind: 'admin_plan_create' }
  | {
      kind: 'admin_plan_wizard';
      step:
        | 'nameFa'
        | 'nameEn'
        | 'priceStars'
        | 'durationDays'
        | 'maxChannels'
        | 'maxSourcesPerChannel'
        | 'dailyPosts'
        | 'dailyAiRequests'
        | 'allowDiscussionQa';
      draft: {
        nameFa?: string;
        nameEn?: string;
        priceStars?: number;
        durationDays?: number;
        maxChannels?: number;
        maxSourcesPerChannel?: number;
        dailyPosts?: number;
        dailyAiRequests?: number;
      };
    }
  | { kind: 'admin_manual_pay_text'; locale: Locale }
  | { kind: 'admin_plan_edit'; planId: number }
  | {
      kind: 'admin_plan_field';
      planId: number;
      field:
        | 'durationDays'
        | 'maxChannels'
        | 'maxSourcesPerChannel'
        | 'dailyPosts'
        | 'dailyAiRequests'
        | 'priceStars';
    }
  | { kind: 'admin_promo_create' }
  | { kind: 'admin_receipt_reject'; receiptId: number }
  | { kind: 'admin_broadcast_body'; audience: BroadcastAudience }
  | {
      kind: 'admin_text_edit';
      locale: Locale;
      key: MessageKey;
      filter: 'all' | 'custom';
      page: number;
    };

const DIALOG_TTL_SECONDS = 900; // 15 minutes

export class DialogStore {
  constructor(private readonly kv: KvStore) {}

  private key(userId: number): string {
    return `dialog:${userId}`;
  }

  async get(userId: number): Promise<DialogState | null> {
    return this.kv.get<DialogState>(this.key(userId));
  }

  async set(userId: number, state: DialogState): Promise<void> {
    await this.kv.set(this.key(userId), state, DIALOG_TTL_SECONDS);
  }

  async clear(userId: number): Promise<void> {
    await this.kv.delete(this.key(userId));
  }
}
