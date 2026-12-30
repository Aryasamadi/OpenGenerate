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
  renderAdminChannelDetail,
  renderAdminChannelsList,
  renderChannelArchiveConfirm,
  renderChannelContent,
  renderChannelDetail,
  renderChannelOwnershipMenu,
  renderChannelPublishing,
  renderChannelSettingsHub,
  renderChannelsList,
  renderCreatorRecoveryIssued,
  renderTransferTokenScreen,
} from './screens/channel-screens.js';
import { renderPrompt } from './screens/user-screens.js';

const STYLES: readonly WritingStyle[] = ['news', 'concise', 'detailed', 'casual', 'formal'];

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
        return { view: renderChannelOwnershipMenu(tr) };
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
        return { view: renderChannelDetail(updated, tr) };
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
        return { view: renderChannelPublishing(updated, tr) };
      }
      case 'lg': {
        const id = parsePosInt(parts[2], 0);
        const cur = await this.deps.channels.getChannelForActor(user.id, id);
        const updated = await this.deps.channels.updatePublishingSettings(user.id, id, {
          language: cur.language === 'fa' ? 'en' : 'fa',
        });
        return { view: renderChannelPublishing(updated, tr) };
      }
      case 'cr': {
        const id = parsePosInt(parts[2], 0);
        const cur = await this.deps.channels.getChannelForActor(user.id, id);
        const updated = await this.deps.channels.updateContentConfig(user.id, id, {
          continueReadingEnabled: !cur.contentConfig.continueReadingEnabled,
        });
        return { view: renderChannelPublishing(updated, tr) };
      }
      case 'tz': {
        const id = parsePosInt(parts[2], 0);
        await this.deps.channels.getChannelForActor(user.id, id);
        await this.deps.dialogs.set(user.id, { kind: 'channel_edit_tz', channelId: id });
        return { view: renderPrompt(tr('ch_tz_prompt'), tr, `ch:pub:${id}`) };
      }
      case 'qh': {
        const id = parsePosInt(parts[2], 0);
        await this.deps.channels.getChannelForActor(user.id, id);
        await this.deps.dialogs.set(user.id, { kind: 'channel_edit_quiet', channelId: id });
        return { view: renderPrompt(tr('ch_quiet_prompt'), tr, `ch:pub:${id}`) };
      }

      // --- Content & AI Settings ---
      case 'cnt': {
        const id = parsePosInt(parts[2], 0);
        const ch = await this.deps.channels.getChannelForActor(user.id, id);
        return { view: renderChannelContent(ch, tr) };
      }
      case 'tp': {
        const id = parsePosInt(parts[2], 0);
        await this.deps.channels.getChannelForActor(user.id, id);
        await this.deps.dialogs.set(user.id, { kind: 'channel_edit_topics', channelId: id });
        return { view: renderPrompt(tr('ch_topics_prompt'), tr, `ch:cnt:${id}`) };
      }
      case 'st': {
        const id = parsePosInt(parts[2], 0);
        const cur = await this.deps.channels.getChannelForActor(user.id, id);
        const idx = STYLES.indexOf(cur.contentConfig.style);
        const nextStyle = STYLES[(idx + 1) % STYLES.length]!;
        const updated = await this.deps.channels.updateContentConfig(user.id, id, {
          style: nextStyle,
        });
        return { view: renderChannelContent(updated, tr) };
      }
      case 'af': {
        const id = parsePosInt(parts[2], 0);
        const cur = await this.deps.channels.getChannelForActor(user.id, id);
        const updated = await this.deps.channels.updateContentConfig(user.id, id, {
          adFilterEnabled: !cur.contentConfig.adFilterEnabled,
        });
        return { view: renderChannelContent(updated, tr) };
      }
      case 'qa': {
        const id = parsePosInt(parts[2], 0);
        const cur = await this.deps.channels.getChannelForActor(user.id, id);
        const updated = await this.deps.channels.updateContentConfig(user.id, id, {
          qaEnabled: !cur.contentConfig.qaEnabled,
        });
        return { view: renderChannelContent(updated, tr) };
      }
      case 'sg': {
        const id = parsePosInt(parts[2], 0);
        await this.deps.channels.getChannelForActor(user.id, id);
        await this.deps.dialogs.set(user.id, { kind: 'channel_edit_signature', channelId: id });
        return { view: renderPrompt(tr('ch_signature_prompt'), tr, `ch:cnt:${id}`) };
      }
      case 'pr': {
        const id = parsePosInt(parts[2], 0);
        await this.deps.channels.getChannelForActor(user.id, id);
        await this.deps.dialogs.set(user.id, { kind: 'channel_edit_prompt', channelId: id });
        return { view: renderPrompt(tr('ch_prompt_prompt'), tr, `ch:cnt:${id}`) };
      }

      // --- Ownership Transfer ---
      case 'trn': {
        const id = parsePosInt(parts[2], 0);
        const issued = await this.deps.channels.issueTransferToken(user.id, id);
        return { view: renderTransferTokenScreen(issued.channel, issued.rawToken, tr) };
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
