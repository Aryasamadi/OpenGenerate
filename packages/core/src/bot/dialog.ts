import type { Locale, MessageKey } from '../i18n/index.js';
import type { KvStore } from '../ports.js';
import type { LocaleScope } from '../storage/phase1-repositories.js';

export type DialogState =
  | { kind: 'support_subject' }
  | { kind: 'support_body'; subject: string }
  | { kind: 'support_reply'; ticketId: number }
  | { kind: 'admin_user_search' }
  | { kind: 'admin_ban_reason'; targetUserId: number }
  | { kind: 'admin_ticket_reply'; ticketId: number }
  | { kind: 'admin_mship_input'; localeScope: LocaleScope }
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
