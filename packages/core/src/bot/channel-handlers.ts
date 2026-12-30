import type { ChatMemberUpdated, Message } from '@grammyjs/types';
import { createTranslator, resolveLocale, type Translator } from '../i18n/index.js';
import type { Logger } from '../ports.js';
import type { ChannelService } from '../services/channels.js';
import { DomainError } from '../services/errors.js';
import type { PlanService } from '../services/plans.js';
import type { UiTextService } from '../services/ui-texts.js';
import type { WritingStyle } from '../storage/phase3-repositories.js';
import type { User, UserRepository } from '../storage/repositories.js';
import type { BotApi } from '../telegram/api.js';
import type { DialogState, DialogStore } from './dialog.js';
import { inlineButton, type ScreenView } from './panel.js';
import {
  decodeChannelFilter,
  formatChannelLanguageLabel,
  formatWritingStyleLabel,
  renderAdminChannelDetail,
  renderAdminChannelsList,
  renderChannelArchiveConfirm,
  renderChannelContent,
  renderChannelDetail,
  renderChannelLanguagePicker,
  renderChannelOwnershipMenu,
  renderChannelPublishing,
  renderChannelSettingsHub,
  renderChannelStylePicker,
  renderChannelsList,
  renderCreatorRecoveryIssued,
  renderTransferTokenScreen,
} from './screens/channel-screens.js';
import { renderPrompt } from './screens/user-screens.js';

const PRESET_LANG_MAP: Record<string, string> = {
  fa: 'fa',
  fa_col: 'فارسی عامیانه و صمیمی',
  en: 'en',
  ar: 'العربية',
  it: 'ایتالیایی (Italian)',
  ru: 'روسی (Russian)',
};

const VALID_STYLES = new Set<WritingStyle>(['news', 'concise', 'detailed', 'casual', 'formal']);

export interface ChannelHandlerDeps {
  api: BotApi;
  users: UserRepository;
  logger: Logger;
  dialogs: DialogStore;
  channels: ChannelService;
  plans: PlanService;
  uiTexts: UiTextService;
}

export class ChannelBotHandlers {
  constructor(private readonly deps: ChannelHandlerDeps) {}

  async renderMyChannels(userId: number, page: number, tr: Translator): Promise<ScreenView> {
    const [list, ent] = await Promise.all([
      this.deps.channels.listUserChannels(userId, page),
      this.deps.plans.getUserEntitlements(userId),
    ]);
    return renderChannelsList(list, { used: list.total, limit: ent.plan.maxChannels }, tr);
  }

  async renderTransferHub(userId: number, tr: Translator): Promise<ScreenView> {
    const list = await this.deps.channels.listUserChannels(userId, 1, 6);
    return renderChannelOwnershipMenu(tr, list.items);
  }

  async handleUserChannelCallback(
    user: User,
    parts: string[],
    tr: Translator,
  ): Promise<{ view: ScreenView; toast?: string; alert?: boolean }> {
    const action = parts[1];
    switch (action) {
      case 'l': {
        const page = parsePosInt(parts[2], 1);
        return { view: await this.renderMyChannels(user.id, page, tr) };
      }
      case 'own':
        return { view: await this.renderTransferHub(user.id, tr) };
      case 'add': {
        await this.deps.dialogs.set(user.id, { kind: 'channel_register' });
        return { view: renderPrompt(tr('ch_register_prompt'), tr, 'ch:l:1') };
      }
      case 'clm': {
        await this.deps.dialogs.set(user.id, { kind: 'channel_claim_token' });
        return { view: renderPrompt(tr('ch_claim_prompt'), tr, 'ch:own') };
      }
      case 'rec': {
        await this.deps.dialogs.set(user.id, { kind: 'channel_recover_creator' });
        return { view: renderPrompt(tr('ch_recover_prompt'), tr, 'ch:own') };
      }
      case 'v': {
        const id = parsePosInt(parts[2], 0);
        const ch = await this.deps.channels.getChannelForActor(user.id, id);
        return { view: renderChannelDetail(ch, tr) };
      }
      case 'cfg': {
        const id = parsePosInt(parts[2], 0);
        const ch = await this.deps.channels.getChannelForActor(user.id, id);
        return { view: renderChannelSettingsHub(ch, tr) };
      }
      case 'tog': {
        const id = parsePosInt(parts[2], 0);
        const cur = await this.deps.channels.getChannelForActor(user.id, id);
        const next = cur.status === 'active' ? 'paused' : 'active';
        const updated = await this.deps.channels.setChannelStatus(user.id, id, next);
        return {
          view: renderChannelDetail(updated, tr),
          toast: updated.status === 'active' ? tr('toast_ch_resumed') : tr('toast_ch_paused'),
        };
      }
      case 'ver': {
        const id = parsePosInt(parts[2], 0);
        const updated = await this.deps.channels.verifyChannelPermissions(user.id, id);
        return {
          view: renderChannelDetail(updated, tr),
          toast:
            updated.status === 'permissions_error' ? tr('ch_verified_err') : tr('ch_verified_ok'),
          alert: updated.status === 'permissions_error',
        };
      }
      case 'arcc': {
        const id = parsePosInt(parts[2], 0);
        const ch = await this.deps.channels.getChannelForActor(user.id, id);
        return { view: renderChannelArchiveConfirm(ch, tr) };
      }
      case 'arc': {
        const id = parsePosInt(parts[2], 0);
        await this.deps.channels.setChannelStatus(user.id, id, 'archived');
        return {
          view: await this.renderMyChannels(user.id, 1, tr),
          toast: tr('ch_archived_ok'),
        };
      }

      // --- Publishing Settings ---
      case 'pub': {
        const id = parsePosInt(parts[2], 0);
        const ch = await this.deps.channels.getChannelForActor(user.id, id);
        return { view: renderChannelPublishing(ch, tr) };
      }
      case 'pm': {
        const id = parsePosInt(parts[2], 0);
        const cur = await this.deps.channels.getChannelForActor(user.id, id);
        const updated = await this.deps.channels.updatePublishingSettings(user.id, id, {
          publishMode: cur.publishMode === 'auto' ? 'manual' : 'auto',
        });
        const modeLabel =
          updated.publishMode === 'auto' ? tr('publish_mode_auto') : tr('publish_mode_manual');
        return {
          view: renderChannelPublishing(updated, tr),
          toast: tr('toast_mode_changed', { mode: modeLabel }),
        };
      }
      case 'lg': {
        const id = parsePosInt(parts[2], 0);
        const ch = await this.deps.channels.getChannelForActor(user.id, id);
        await this.deps.dialogs.set(user.id, { kind: 'channel_edit_lang', channelId: id });
        return { view: renderChannelLanguagePicker(ch, tr) };
      }
      case 'lgs': {
        const id = parsePosInt(parts[2], 0);
        const presetCode = parts[3] ?? 'fa';
        const nextLang = PRESET_LANG_MAP[presetCode] ?? 'fa';
        const updated = await this.deps.channels.updatePublishingSettings(user.id, id, {
          language: nextLang,
        });
        await this.deps.dialogs.clear(user.id);
        return {
          view: renderChannelPublishing(updated, tr),
          toast: tr('toast_lang_changed', {
            lang: formatChannelLanguageLabel(updated.language, tr),
          }),
        };
      }
      case 'cr': {
        const id = parsePosInt(parts[2], 0);
        const cur = await this.deps.channels.getChannelForActor(user.id, id);
        const updated = await this.deps.channels.updateContentConfig(user.id, id, {
          continueReadingEnabled: !cur.contentConfig.continueReadingEnabled,
        });
        return {
          view: renderChannelPublishing(updated, tr),
          toast: updated.contentConfig.continueReadingEnabled
            ? tr('toast_more_link_on')
            : tr('toast_more_link_off'),
        };
      }
      case 'tz': {
        const id = parsePosInt(parts[2], 0);
        const ch = await this.deps.channels.getChannelForActor(user.id, id);
        await this.deps.dialogs.set(user.id, { kind: 'channel_edit_tz', channelId: id });
        return {
          view: renderPrompt(tr('ch_tz_prompt', { current: ch.timezone }), tr, `ch:pub:${id}`, [
            inlineButton(tr('btn_reset_default'), `ch:rst:${id}:tz`),
          ]),
        };
      }
      case 'qh': {
        const id = parsePosInt(parts[2], 0);
        const ch = await this.deps.channels.getChannelForActor(user.id, id);
        const current =
          ch.quietHoursStart !== null && ch.quietHoursEnd !== null
            ? `${String(ch.quietHoursStart).padStart(2, '0')}:00–${String(ch.quietHoursEnd).padStart(2, '0')}:00`
            : tr('ch_off_label');
        await this.deps.dialogs.set(user.id, { kind: 'channel_edit_quiet', channelId: id });
        return {
          view: renderPrompt(tr('ch_quiet_prompt', { current }), tr, `ch:pub:${id}`, [
            inlineButton(tr('btn_reset_default'), `ch:rst:${id}:qh`),
          ]),
        };
      }

      // --- Content & AI Settings ---
      case 'cnt': {
        const id = parsePosInt(parts[2], 0);
        const ch = await this.deps.channels.getChannelForActor(user.id, id);
        return { view: renderChannelContent(ch, tr) };
      }
      case 'tp': {
        const id = parsePosInt(parts[2], 0);
        const ch = await this.deps.channels.getChannelForActor(user.id, id);
        const current =
          ch.contentConfig.topics.length > 0
            ? ch.contentConfig.topics.join('، ')
            : tr('ch_default_auto_label');
        await this.deps.dialogs.set(user.id, { kind: 'channel_edit_topics', channelId: id });
        return {
          view: renderPrompt(tr('ch_topics_prompt', { current }), tr, `ch:cnt:${id}`, [
            inlineButton(tr('btn_reset_default'), `ch:rst:${id}:tp`),
          ]),
        };
      }
      case 'st': {
        const id = parsePosInt(parts[2], 0);
        const ch = await this.deps.channels.getChannelForActor(user.id, id);
        await this.deps.dialogs.set(user.id, { kind: 'channel_edit_style', channelId: id });
        return { view: renderChannelStylePicker(ch, tr) };
      }
      case 'sts': {
        const id = parsePosInt(parts[2], 0);
        const code = (parts[3] ?? 'news') as WritingStyle;
        const nextStyle: WritingStyle = VALID_STYLES.has(code) ? code : 'news';
        const updated = await this.deps.channels.updateContentConfig(user.id, id, {
          style: nextStyle,
          customStyle: null,
        });
        await this.deps.dialogs.clear(user.id);
        return {
          view: renderChannelContent(updated, tr),
          toast: tr('toast_style_changed', {
            style: formatWritingStyleLabel(updated.contentConfig.style, null, tr),
          }),
        };
      }
      case 'ht': {
        const id = parsePosInt(parts[2], 0);
        const cur = await this.deps.channels.getChannelForActor(user.id, id);
        const updated = await this.deps.channels.updateContentConfig(user.id, id, {
          hashtagsEnabled: !cur.contentConfig.hashtagsEnabled,
        });
        return {
          view: renderChannelContent(updated, tr),
          toast: updated.contentConfig.hashtagsEnabled
            ? tr('toast_hashtags_on')
            : tr('toast_hashtags_off'),
        };
      }
      case 'af': {
        const id = parsePosInt(parts[2], 0);
        const cur = await this.deps.channels.getChannelForActor(user.id, id);
        const updated = await this.deps.channels.updateContentConfig(user.id, id, {
          adFilterEnabled: !cur.contentConfig.adFilterEnabled,
        });
        return {
          view: renderChannelContent(updated, tr),
          toast: updated.contentConfig.adFilterEnabled
            ? tr('toast_adfilter_on')
            : tr('toast_adfilter_off'),
        };
      }
      case 'qa': {
        const id = parsePosInt(parts[2], 0);
        const cur = await this.deps.channels.getChannelForActor(user.id, id);
        const updated = await this.deps.channels.updateContentConfig(user.id, id, {
          qaEnabled: !cur.contentConfig.qaEnabled,
        });
        return {
          view: renderChannelContent(updated, tr),
          toast: updated.contentConfig.qaEnabled ? tr('toast_enabled') : tr('toast_paused'),
        };
      }
      case 'sg': {
        const id = parsePosInt(parts[2], 0);
        const ch = await this.deps.channels.getChannelForActor(user.id, id);
        const current = ch.contentConfig.signature ?? tr('ch_default_none_label');
        await this.deps.dialogs.set(user.id, { kind: 'channel_edit_signature', channelId: id });
        return {
          view: renderPrompt(tr('ch_signature_prompt', { current }), tr, `ch:cnt:${id}`, [
            inlineButton(tr('btn_reset_default'), `ch:rst:${id}:sg`),
          ]),
        };
      }
      case 'pr': {
        const id = parsePosInt(parts[2], 0);
        const ch = await this.deps.channels.getChannelForActor(user.id, id);
        const current = ch.contentConfig.aiPrompt ?? tr('ch_prompt_default_sample');
        await this.deps.dialogs.set(user.id, { kind: 'channel_edit_prompt', channelId: id });
        return {
          view: renderPrompt(tr('ch_prompt_prompt', { current }), tr, `ch:cnt:${id}`, [
            inlineButton(tr('btn_reset_default'), `ch:rst:${id}:pr`),
          ]),
        };
      }

      // --- 1-Tap Reset to Default for any Channel Setting ---
      case 'rst': {
        const id = parsePosInt(parts[2], 0);
        const field = parts[3] ?? '';
        await this.deps.dialogs.clear(user.id);
        switch (field) {
          case 'lg': {
            const updated = await this.deps.channels.updatePublishingSettings(user.id, id, {
              language: 'fa',
            });
            return { view: renderChannelPublishing(updated, tr), toast: tr('toast_reset_ok') };
          }
          case 'tz': {
            const updated = await this.deps.channels.updatePublishingSettings(user.id, id, {
              timezone: 'Asia/Tehran',
            });
            return { view: renderChannelPublishing(updated, tr), toast: tr('toast_reset_ok') };
          }
          case 'qh': {
            const updated = await this.deps.channels.updatePublishingSettings(user.id, id, {
              quietHoursStart: null,
              quietHoursEnd: null,
            });
            return { view: renderChannelPublishing(updated, tr), toast: tr('toast_reset_ok') };
          }
          case 'st': {
            const updated = await this.deps.channels.updateContentConfig(user.id, id, {
              style: 'news',
              customStyle: null,
            });
            return { view: renderChannelContent(updated, tr), toast: tr('toast_reset_ok') };
          }
          case 'tp': {
            const updated = await this.deps.channels.updateContentConfig(user.id, id, {
              topics: [],
            });
            return { view: renderChannelContent(updated, tr), toast: tr('toast_reset_ok') };
          }
          case 'sg': {
            const updated = await this.deps.channels.updateContentConfig(user.id, id, {
              signature: null,
            });
            return { view: renderChannelContent(updated, tr), toast: tr('toast_reset_ok') };
          }
          case 'pr': {
            const updated = await this.deps.channels.updateContentConfig(user.id, id, {
              aiPrompt: null,
            });
            return { view: renderChannelContent(updated, tr), toast: tr('toast_reset_ok') };
          }
          default: {
            const ch = await this.deps.channels.getChannelForActor(user.id, id);
            return { view: renderChannelDetail(ch, tr) };
          }
        }
      }

      // --- Ownership Transfer ---
      case 'trn': {
        const id = parsePosInt(parts[2], 0);
        const issued = await this.deps.channels.issueTransferToken(user.id, id);
        return {
          view: renderTransferTokenScreen(issued.channel, issued.rawToken, tr),
          toast: tr('toast_transfer_issued'),
        };
      }
      case 'rev': {
        const id = parsePosInt(parts[2], 0);
        await this.deps.channels.revokeActiveTokens(user.id, id);
        const ch = await this.deps.channels.getChannelForActor(user.id, id);
        return { view: renderChannelDetail(ch, tr), toast: tr('ch_tokens_revoked') };
      }

      default:
        return { view: await this.renderMyChannels(user.id, 1, tr) };
    }
  }

  async handleAdminChannelCallback(
    admin: User,
    parts: string[],
    tr: Translator,
  ): Promise<{ view: ScreenView; toast?: string; alert?: boolean } | null> {
    const action = parts[1];
    switch (action) {
      case 'chl': {
        const filter = decodeChannelFilter(parts[2]);
        const page = parsePosInt(parts[3], 1);
        const list = await this.deps.channels.listAllChannelsAdmin(admin.id, filter, page);
        return { view: renderAdminChannelsList(filter, list, tr) };
      }
      case 'chv': {
        const id = parsePosInt(parts[2], 0);
        const ch = await this.deps.channels.getChannelForActor(admin.id, id);
        return { view: renderAdminChannelDetail(ch, tr) };
      }
      case 'chver': {
        const id = parsePosInt(parts[2], 0);
        const ch = await this.deps.channels.verifyChannelPermissions(admin.id, id);
        return {
          view: renderAdminChannelDetail(ch, tr),
          toast: ch.status === 'permissions_error' ? tr('ch_verified_err') : tr('ch_verified_ok'),
          alert: ch.status === 'permissions_error',
        };
      }
      case 'chrec': {
        const id = parsePosInt(parts[2], 0);
        const issued = await this.deps.channels.issueAdminRecoveryToken(admin.id, id);
        return {
          view: {
            text: tr('admin_recovery_issued', {
              title: issued.channel.title,
              token: issued.rawToken,
            }),
            keyboard: [[inlineButton(tr('btn_back'), `adm:chv:${id}`)]],
          },
          toast: tr('toast_transfer_issued'),
        };
      }
      case 'charc': {
        const id = parsePosInt(parts[2], 0);
        await this.deps.channels.setChannelStatus(admin.id, id, 'archived');
        const list = await this.deps.channels.listAllChannelsAdmin(admin.id, 'all', 1);
        return { view: renderAdminChannelsList('all', list, tr), toast: tr('ch_archived_ok') };
      }
      default:
        return null;
    }
  }

  /** Returns a ScreenView if the dialog belongs to Phase 3 channels, or null otherwise. */
  async handleChannelDialogInput(
    user: User,
    message: Message,
    dialog: DialogState,
    tr: Translator,
  ): Promise<ScreenView | null> {
    const text = (message.text ?? '').trim();

    switch (dialog.kind) {
      case 'channel_register': {
        const chatIdent = extractForwardedChannelId(message) ?? text;
        const { channel, restored } = await this.deps.channels.registerChannel(user.id, chatIdent);
        await this.deps.dialogs.clear(user.id);
        const banner = restored
          ? tr('ch_restored_ok', { title: channel.title })
          : tr('ch_registered_ok', { title: channel.title });
        return renderChannelDetail(channel, tr, banner);
      }

      case 'channel_claim_token': {
        const res = await this.deps.channels.redeemOwnershipToken(user.id, text);
        await this.deps.dialogs.clear(user.id);
        await this.notifyPreviousOwner(res.previousOwnerId, res.channel.title, res.newOwnerId);
        return renderChannelDetail(
          res.channel,
          tr,
          tr('ch_claim_ok', { title: res.channel.title }),
        );
      }

      case 'channel_recover_creator': {
        const chatIdent = extractForwardedChannelId(message) ?? text;
        const issued = await this.deps.channels.initiateCreatorRecovery(user.id, chatIdent);
        await this.deps.dialogs.clear(user.id);
        return renderCreatorRecoveryIssued(issued.channel, issued.rawToken, tr);
      }

      case 'channel_edit_lang': {
        const langValue = text.toLowerCase() === 'clear' ? 'fa' : text;
        const updated = await this.deps.channels.updatePublishingSettings(
          user.id,
          dialog.channelId,
          { language: langValue },
        );
        await this.deps.dialogs.clear(user.id);
        return renderChannelPublishing(updated, tr);
      }

      case 'channel_edit_style': {
        const lower = text.toLowerCase();
        const updated =
          lower === 'clear'
            ? await this.deps.channels.updateContentConfig(user.id, dialog.channelId, {
                style: 'news',
                customStyle: null,
              })
            : VALID_STYLES.has(lower as WritingStyle)
              ? await this.deps.channels.updateContentConfig(user.id, dialog.channelId, {
                  style: lower as WritingStyle,
                  customStyle: null,
                })
              : await this.deps.channels.updateContentConfig(user.id, dialog.channelId, {
                  customStyle: text.slice(0, 120),
                });
        await this.deps.dialogs.clear(user.id);
        return renderChannelContent(updated, tr);
      }

      case 'channel_edit_tz': {
        const updated = await this.deps.channels.updatePublishingSettings(
          user.id,
          dialog.channelId,
          { timezone: text },
        );
        await this.deps.dialogs.clear(user.id);
        return renderChannelPublishing(updated, tr);
      }

      case 'channel_edit_quiet': {
        if (text.toLowerCase() === 'off') {
          const updated = await this.deps.channels.updatePublishingSettings(
            user.id,
            dialog.channelId,
            { quietHoursStart: null, quietHoursEnd: null },
          );
          await this.deps.dialogs.clear(user.id);
          return renderChannelPublishing(updated, tr);
        }
        const m = /^(\d{1,2})\s*[-–:]\s*(\d{1,2})$/.exec(text);
        if (!m) {
          throw new DomainError('VALIDATION', 'Send START-END (e.g. 23-7) or "off".');
        }
        const updated = await this.deps.channels.updatePublishingSettings(
          user.id,
          dialog.channelId,
          { quietHoursStart: Number(m[1]), quietHoursEnd: Number(m[2]) },
        );
        await this.deps.dialogs.clear(user.id);
        return renderChannelPublishing(updated, tr);
      }

      case 'channel_edit_topics': {
        const topics =
          text.toLowerCase() === 'clear'
            ? []
            : text
                .split(/[,،\n]+/)
                .map((s) => s.trim())
                .filter(Boolean);
        const updated = await this.deps.channels.updateContentConfig(user.id, dialog.channelId, {
          topics,
        });
        await this.deps.dialogs.clear(user.id);
        return renderChannelContent(updated, tr);
      }

      case 'channel_edit_signature': {
        const signature = text.toLowerCase() === 'clear' ? null : text;
        const updated = await this.deps.channels.updateContentConfig(user.id, dialog.channelId, {
          signature,
        });
        await this.deps.dialogs.clear(user.id);
        return renderChannelContent(updated, tr);
      }

      case 'channel_edit_prompt': {
        const aiPrompt = text.toLowerCase() === 'clear' ? null : text;
        const updated = await this.deps.channels.updateContentConfig(user.id, dialog.channelId, {
          aiPrompt,
        });
        await this.deps.dialogs.clear(user.id);
        return renderChannelContent(updated, tr);
      }

      default:
        return null;
    }
  }

  /** Handle real-time `my_chat_member` updates and notify the channel owner on rights loss/recovery. */
  async handleMyChatMemberUpdate(update: ChatMemberUpdated): Promise<void> {
    const res = await this.deps.channels.handleMyChatMember(update);
    if (!res.channel || (res.event !== 'lost' && res.event !== 'restored')) return;

    try {
      const owner = await this.deps.users.getById(res.channel.ownerUserId);
      if (!owner || owner.isBanned) return;
      const loc = resolveLocale(owner.locale, owner.languageCode);
      const ov = await this.deps.uiTexts.getOverridesMap(loc);
      const otr = createTranslator(loc, ov);

      if (res.event === 'lost') {
        await this.deps.api.call('sendMessage', {
          chat_id: owner.id,
          text: otr('ch_perms_lost_notify', {
            title: res.channel.title,
            error: res.channel.permissionError ?? 'Missing Post Messages right',
          }),
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [[inlineButton(otr('btn_ch_verify'), `ch:ver:${res.channel.id}`)]],
          },
        });
      } else {
        await this.deps.api.call('sendMessage', {
          chat_id: owner.id,
          text: otr('ch_perms_restored_notify', { title: res.channel.title }),
          parse_mode: 'HTML',
        });
      }
    } catch (err) {
      this.deps.logger.warn('channel.notify_owner_failed', {
        channelId: res.channel.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async notifyPreviousOwner(
    previousOwnerId: number,
    channelTitle: string,
    newOwnerId: number,
  ): Promise<void> {
    try {
      const owner = await this.deps.users.getById(previousOwnerId);
      if (!owner || owner.isBanned) return;
      const loc = resolveLocale(owner.locale, owner.languageCode);
      const ov = await this.deps.uiTexts.getOverridesMap(loc);
      const otr = createTranslator(loc, ov);
      await this.deps.api.call('sendMessage', {
        chat_id: previousOwnerId,
        text: otr('ch_owner_transferred_notify', { title: channelTitle, newOwnerId }),
        parse_mode: 'HTML',
      });
    } catch (err) {
      this.deps.logger.warn('channel.notify_transfer_failed', {
        previousOwnerId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

export function extractForwardedChannelId(message: Message): number | null {
  if (message.forward_origin && message.forward_origin.type === 'channel') {
    return message.forward_origin.chat.id;
  }
  return null;
}

function parsePosInt(raw: string | undefined, fallback: number): number {
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : fallback;
}
