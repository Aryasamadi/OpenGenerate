import type { ChatMember, ChatMemberUpdated } from '@grammyjs/types';
import { validateTelegramHtml } from '../i18n/html-validator.js';
import type { Clock, Logger } from '../ports.js';
import { encodeBase64Url, sha256Hex } from '../security/crypto.js';
import {
  type Channel,
  type ChannelContentConfig,
  type ChannelRepository,
  type ChannelStatus,
  type ChannelTokenKind,
  type ChannelTokenRepository,
  normalizeContentConfig,
  type PublishMode,
} from '../storage/phase3-repositories.js';
import type { AuditRepository, PageResult, UserRepository } from '../storage/repositories.js';
import { type BotApi, TelegramApiError } from '../telegram/api.js';
import { DomainError } from './errors.js';
import type { PlanService } from './plans.js';
import type { UserManagementService } from './user-management.js';

const VALID_CHAT_INPUT = /^(?:-\d{5,20}|@[A-Za-z][A-Za-z0-9_]{3,31})$/;
const TRANSFER_TOKEN_TTL_SECONDS = 15 * 60; // 15 minutes
const RECOVERY_TOKEN_TTL_SECONDS = 30 * 60; // 30 minutes
const CREATOR_RECOVERY_TTL_SECONDS = 10 * 60; // 10 minutes

export interface IssuedChannelToken {
  rawToken: string;
  kind: ChannelTokenKind;
  channel: Channel;
  expiresAt: number;
  targetUserId: number | null;
}

export interface OwnershipTransferResult {
  channel: Channel;
  previousOwnerId: number;
  newOwnerId: number;
  kind: ChannelTokenKind;
}

export interface MyChatMemberResult {
  event: 'ignored' | 'lost' | 'restored' | 'updated';
  channel?: Channel;
}

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function generateSecureToken(prefix: 'ogt_' | 'ogr_'): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return `${prefix}${encodeBase64Url(bytes)}`;
}

function extractBotRights(member: ChatMember): {
  isAdmin: boolean;
  canPost: boolean;
  canEdit: boolean;
  canDelete: boolean;
} {
  if (member.status !== 'administrator') {
    return { isAdmin: false, canPost: false, canEdit: false, canDelete: false };
  }
  return {
    isAdmin: true,
    canPost: member.can_post_messages === true,
    canEdit: member.can_edit_messages === true,
    canDelete: member.can_delete_messages === true,
  };
}

function hasChannelAdminRights(member: ChatMember): { isCreator: boolean; canManage: boolean } {
  if (member.status === 'creator') return { isCreator: true, canManage: true };
  if (member.status === 'administrator') {
    return { isCreator: false, canManage: member.can_post_messages === true };
  }
  return { isCreator: false, canManage: false };
}

export class ChannelService {
  private botIdCache: number | null = null;

  constructor(
    private readonly channels: ChannelRepository,
    private readonly tokens: ChannelTokenRepository,
    private readonly users: UserRepository,
    private readonly audit: AuditRepository,
    private readonly api: BotApi,
    private readonly clock: Clock,
    private readonly logger: Logger,
    private readonly plans: PlanService,
    private readonly userMgmt: UserManagementService,
  ) {}

  // ---------------------------------------------------------------------------
  // Registration & Live Permission Verification
  // ---------------------------------------------------------------------------

  async registerChannel(
    userId: number,
    chatIdentifier: string | number,
  ): Promise<{ channel: Channel; restored: boolean }> {
    const user = await this.users.getById(userId);
    if (!user || user.isBanned) {
      throw new DomainError('FORBIDDEN', 'Account is not allowed to register channels.');
    }

    const rawId =
      typeof chatIdentifier === 'number' ? String(chatIdentifier) : chatIdentifier.trim();
    if (!VALID_CHAT_INPUT.test(rawId)) {
      throw new DomainError(
        'VALIDATION',
        'Provide a public @channelusername, numeric -100... channel ID, or forward a message from the channel.',
      );
    }

    // 1. Check plan channel quota
    await this.assertChannelQuota(userId);

    // 2. Fetch channel metadata via getChat
    const chatInfo = await this.fetchTelegramChannel(rawId);

    // 3. Check if already registered
    const existing = await this.channels.getByTelegramChatId(chatInfo.telegramChatId);
    if (existing) {
      if (existing.ownerUserId !== userId) {
        throw new DomainError(
          'CONFLICT',
          'This channel is already registered by another account. Ask the owner for a transfer token, or use Creator Recovery if you are the Telegram channel creator.',
        );
      }
      if (existing.status !== 'archived') {
        throw new DomainError('CONFLICT', 'This channel is already registered in your workspace.');
      }
    }

    // 4. Verify live user ownership/admin rights and bot posting permissions
    await this.verifyUserCanManageInTelegram(chatInfo.telegramChatId, userId, false);
    const botRights = await this.verifyBotPermissionsInTelegram(chatInfo.telegramChatId);

    let channel: Channel;
    let restored = false;
    if (existing && existing.status === 'archived') {
      channel = (await this.channels.updateMetadataAndPermissions(existing.id, {
        title: chatInfo.title,
        username: chatInfo.username,
        linkedChatId: chatInfo.linkedChatId,
        status: 'active',
        botCanPost: botRights.canPost,
        botCanEdit: botRights.canEdit,
        botCanDelete: botRights.canDelete,
        permissionError: null,
      }))!;
      restored = true;
    } else {
      const defaultLang = user.locale === 'en' ? 'en' : 'fa';
      const defaultTz = defaultLang === 'fa' ? 'Asia/Tehran' : 'UTC';
      channel = await this.channels.create({
        telegramChatId: chatInfo.telegramChatId,
        ownerUserId: userId,
        title: chatInfo.title,
        username: chatInfo.username,
        linkedChatId: chatInfo.linkedChatId,
        botCanPost: botRights.canPost,
        botCanEdit: botRights.canEdit,
        botCanDelete: botRights.canDelete,
        language: defaultLang,
        timezone: defaultTz,
      });
    }

    // Auto-promote ordinary users to channel_admin when they own a channel (never touch super_admin).
    if (user.role === 'user') {
      await this.users.setRole(userId, 'channel_admin');
    }

    await this.audit.record({
      actorId: userId,
      action: restored ? 'channel.restored' : 'channel.registered',
      targetType: 'channel',
      targetId: String(channel.id),
      details: {
        telegramChatId: channel.telegramChatId,
        title: channel.title,
        linkedChatId: channel.linkedChatId,
      },
    });

    return { channel, restored };
  }

  /** Re-verify live Telegram metadata, bot rights, and owner rights for an existing channel. */
  async verifyChannelPermissions(actorId: number, channelId: number): Promise<Channel> {
    const channel = await this.assertOwnerOrSuperAdmin(actorId, channelId);
    if (channel.status === 'archived') {
      throw new DomainError('CONFLICT', 'Archived channels must be re-registered first.');
    }

    let title = channel.title;
    let username = channel.username;
    let linkedChatId = channel.linkedChatId;

    try {
      const info = await this.fetchTelegramChannel(String(channel.telegramChatId));
      title = info.title;
      username = info.username;
      linkedChatId = info.linkedChatId;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const updated = (await this.channels.updateMetadataAndPermissions(channel.id, {
        status: 'permissions_error',
        botCanPost: false,
        botCanEdit: false,
        botCanDelete: false,
        permissionError: msg.slice(0, 300),
      }))!;
      await this.audit.record({
        actorId,
        action: 'channel.permissions_check_failed',
        targetType: 'channel',
        targetId: String(channel.id),
        details: { error: msg },
      });
      return updated;
    }

    const botId = await this.getBotId();
    let botRights = { isAdmin: false, canPost: false, canEdit: false, canDelete: false };
    let errorMsg: string | null = null;

    try {
      const botMember = await this.api.call('getChatMember', {
        chat_id: channel.telegramChatId,
        user_id: botId,
      });
      botRights = extractBotRights(botMember);
      if (!botRights.isAdmin || !botRights.canPost) {
        errorMsg = 'Bot must be an administrator with "Post Messages" permission.';
      }
    } catch (err) {
      errorMsg =
        err instanceof TelegramApiError
          ? `Bot access error: ${err.description}`
          : 'Could not verify bot permissions.';
    }

    if (!errorMsg) {
      try {
        const ownerMember = await this.api.call('getChatMember', {
          chat_id: channel.telegramChatId,
          user_id: channel.ownerUserId,
        });
        if (!hasChannelAdminRights(ownerMember).canManage) {
          errorMsg = 'Channel owner no longer has administrator posting permissions in Telegram.';
        }
      } catch (err) {
        errorMsg =
          err instanceof TelegramApiError
            ? `Owner verification error: ${err.description}`
            : 'Could not verify owner permissions.';
      }
    }

    const nextStatus: ChannelStatus = errorMsg
      ? 'permissions_error'
      : channel.status === 'paused'
        ? 'paused'
        : 'active';

    const updated = (await this.channels.updateMetadataAndPermissions(channel.id, {
      title,
      username,
      linkedChatId,
      status: nextStatus,
      botCanPost: botRights.canPost,
      botCanEdit: botRights.canEdit,
      botCanDelete: botRights.canDelete,
      permissionError: errorMsg,
    }))!;

    await this.audit.record({
      actorId,
      action: errorMsg ? 'channel.permissions_check_failed' : 'channel.permissions_verified',
      targetType: 'channel',
      targetId: String(channel.id),
      details: { status: nextStatus, botCanPost: botRights.canPost, linkedChatId, error: errorMsg },
    });

    return updated;
  }

  /** React to real-time Telegram `my_chat_member` updates when bot rights change in a channel. */
  async handleMyChatMember(update: ChatMemberUpdated): Promise<MyChatMemberResult> {
    if (update.chat.type !== 'channel') return { event: 'ignored' };
    const channel = await this.channels.getByTelegramChatId(update.chat.id);
    if (!channel || channel.status === 'archived') return { event: 'ignored' };

    const rights = extractBotRights(update.new_chat_member);
    const title =
      'title' in update.chat && typeof update.chat.title === 'string'
        ? update.chat.title
        : channel.title;
    const username = 'username' in update.chat ? (update.chat.username ?? null) : channel.username;

    if (!rights.isAdmin || !rights.canPost) {
      const errorMsg =
        update.new_chat_member.status === 'kicked' || update.new_chat_member.status === 'left'
          ? 'Bot was removed from the channel.'
          : 'Bot lost administrator or "Post Messages" permission.';
      const updated = (await this.channels.updateMetadataAndPermissions(channel.id, {
        title,
        username,
        status: 'permissions_error',
        botCanPost: false,
        botCanEdit: false,
        botCanDelete: false,
        permissionError: errorMsg,
      }))!;
      await this.audit.record({
        actorId: update.from?.id ?? null,
        action: 'channel.permissions_lost',
        targetType: 'channel',
        targetId: String(channel.id),
        details: { newStatus: update.new_chat_member.status, error: errorMsg },
      });
      return { event: 'lost', channel: updated };
    }

    const wasBroken = channel.status === 'permissions_error';
    const nextStatus: ChannelStatus = wasBroken ? 'active' : channel.status;
    const updated = (await this.channels.updateMetadataAndPermissions(channel.id, {
      title,
      username,
      status: nextStatus,
      botCanPost: rights.canPost,
      botCanEdit: rights.canEdit,
      botCanDelete: rights.canDelete,
      permissionError: null,
    }))!;

    if (wasBroken) {
      await this.audit.record({
        actorId: update.from?.id ?? null,
        action: 'channel.permissions_restored',
        targetType: 'channel',
        targetId: String(channel.id),
      });
      return { event: 'restored', channel: updated };
    }

    return { event: 'updated', channel: updated };
  }

  // ---------------------------------------------------------------------------
  // Listing, Inspection & Configuration
  // ---------------------------------------------------------------------------

  async listUserChannels(userId: number, page = 1, pageSize = 6): Promise<PageResult<Channel>> {
    return this.channels.listByOwner(userId, page, pageSize, false);
  }

  async listAllChannelsAdmin(
    actorId: number,
    filter: 'all' | ChannelStatus = 'all',
    page = 1,
    pageSize = 6,
  ): Promise<PageResult<Channel>> {
    await this.userMgmt.assertSuperAdmin(actorId);
    return this.channels.listAll(filter, page, pageSize);
  }

  async getChannelForActor(actorId: number, channelId: number): Promise<Channel> {
    return this.assertOwnerOrSuperAdmin(actorId, channelId);
  }

  async setChannelStatus(
    actorId: number,
    channelId: number,
    nextStatus: 'active' | 'paused' | 'archived',
  ): Promise<Channel> {
    const channel = await this.assertOwnerOrSuperAdmin(actorId, channelId);
    if (nextStatus === 'active' && channel.status === 'permissions_error') {
      throw new DomainError(
        'CONFLICT',
        'Cannot activate channel while permissions are invalid. Re-verify permissions first.',
      );
    }
    if (nextStatus === 'archived') {
      await this.tokens.revokeActive(channel.id);
    }
    const updated = (await this.channels.updateConfig(channel.id, { status: nextStatus }))!;
    await this.audit.record({
      actorId,
      action: `channel.status_${nextStatus}`,
      targetType: 'channel',
      targetId: String(channel.id),
    });
    return updated;
  }

  async updatePublishingSettings(
    actorId: number,
    channelId: number,
    patch: Partial<{
      publishMode: PublishMode;
      language: string;
      timezone: string;
      quietHoursStart: number | null;
      quietHoursEnd: number | null;
    }>,
  ): Promise<Channel> {
    const channel = await this.assertOwnerOrSuperAdmin(actorId, channelId);

    if (
      patch.publishMode !== undefined &&
      patch.publishMode !== 'auto' &&
      patch.publishMode !== 'manual'
    ) {
      throw new DomainError('VALIDATION', 'Publish mode must be "auto" or "manual".');
    }
    if (patch.language !== undefined) {
      const langTrim = patch.language.trim();
      if (!langTrim || langTrim.length > 60 || /[\r\n\t<>]/.test(langTrim)) {
        throw new DomainError(
          'VALIDATION',
          'Language must be 1–60 characters (e.g. فارسی عامیانه, English, ایتالیایی, روسی).',
        );
      }
    }
    if (patch.timezone !== undefined && !isValidTimezone(patch.timezone.trim())) {
      throw new DomainError(
        'VALIDATION',
        `Invalid IANA time zone "${patch.timezone}". Examples: UTC, Asia/Tehran, Europe/Berlin.`,
      );
    }
    const qStart =
      patch.quietHoursStart !== undefined ? patch.quietHoursStart : channel.quietHoursStart;
    const qEnd = patch.quietHoursEnd !== undefined ? patch.quietHoursEnd : channel.quietHoursEnd;
    if ((qStart === null) !== (qEnd === null)) {
      throw new DomainError(
        'VALIDATION',
        'Both quiet hours start and end must be set, or both disabled.',
      );
    }
    if (qStart !== null && qEnd !== null) {
      if (
        !Number.isInteger(qStart) ||
        !Number.isInteger(qEnd) ||
        qStart < 0 ||
        qStart > 23 ||
        qEnd < 0 ||
        qEnd > 23 ||
        qStart === qEnd
      ) {
        throw new DomainError(
          'VALIDATION',
          'Quiet hours must be two distinct hours between 0 and 23.',
        );
      }
    }

    const updated = (await this.channels.updateConfig(channel.id, {
      publishMode: patch.publishMode,
      language: patch.language?.trim(),
      timezone: patch.timezone?.trim(),
      quietHoursStart: patch.quietHoursStart,
      quietHoursEnd: patch.quietHoursEnd,
    }))!;

    await this.audit.record({
      actorId,
      action: 'channel.publishing_updated',
      targetType: 'channel',
      targetId: String(channel.id),
      details: patch as Record<string, unknown>,
    });
    return updated;
  }

  async updateContentConfig(
    actorId: number,
    channelId: number,
    patch: Partial<ChannelContentConfig>,
  ): Promise<Channel> {
    const channel = await this.assertOwnerOrSuperAdmin(actorId, channelId);

    const trimmedSig = patch.signature?.trim();
    if (trimmedSig) {
      const htmlCheck = validateTelegramHtml(trimmedSig, 300);
      if (!htmlCheck.valid) {
        throw new DomainError('VALIDATION', `Invalid signature HTML: ${htmlCheck.error}`);
      }
    }
    if (patch.aiPrompt !== undefined && patch.aiPrompt !== null && patch.aiPrompt.length > 1500) {
      throw new DomainError('VALIDATION', 'AI instructions cannot exceed 1500 characters.');
    }
    if (
      patch.qaSystemPrompt !== undefined &&
      patch.qaSystemPrompt !== null &&
      patch.qaSystemPrompt.length > 1000
    ) {
      throw new DomainError('VALIDATION', 'Q&A instructions cannot exceed 1000 characters.');
    }
    if (patch.qaEnabled === true) {
      const ent = await this.plans.getUserEntitlements(channel.ownerUserId);
      if (!ent.hasActivePlan || !ent.plan.allowDiscussionQa) {
        throw new DomainError(
          'FORBIDDEN',
          'Discussion group AI Q&A requires a plan with Discussion Q&A enabled.',
          { limitKind: 'discussion_qa', planName: ent.plan.nameEn },
        );
      }
      let effectiveLinkedChatId = channel.linkedChatId;
      if (!effectiveLinkedChatId) {
        try {
          const liveInfo = await this.fetchTelegramChannel(String(channel.telegramChatId));
          if (liveInfo.linkedChatId) {
            effectiveLinkedChatId = liveInfo.linkedChatId;
            await this.channels.updateLinkedChatId(channel.id, liveInfo.linkedChatId);
          }
        } catch (err) {
          this.logger.debug('channel.qa_linked_chat_sync_failed', {
            channelId: channel.id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      if (!effectiveLinkedChatId) {
        throw new DomainError(
          'CONFLICT',
          'Link a discussion group to this channel in Telegram first, then re-verify channel permissions.',
          { errorKey: 'qa_err_no_linked_group' },
        );
      }
    }

    const merged = normalizeContentConfig({
      ...channel.contentConfig,
      ...patch,
      signature:
        patch.signature !== undefined
          ? patch.signature?.trim() || null
          : channel.contentConfig.signature,
      aiPrompt:
        patch.aiPrompt !== undefined
          ? patch.aiPrompt?.trim() || null
          : channel.contentConfig.aiPrompt,
      qaSystemPrompt:
        patch.qaSystemPrompt !== undefined
          ? patch.qaSystemPrompt?.trim() || null
          : channel.contentConfig.qaSystemPrompt,
      topics:
        patch.topics !== undefined
          ? patch.topics
              .map((t) => t.trim())
              .filter(Boolean)
              .slice(0, 20)
          : channel.contentConfig.topics,
      blockedKeywords:
        patch.blockedKeywords !== undefined
          ? patch.blockedKeywords
              .map((k) => k.trim())
              .filter(Boolean)
              .slice(0, 50)
          : channel.contentConfig.blockedKeywords,
    });

    const updated = (await this.channels.updateConfig(channel.id, { contentConfig: merged }))!;
    await this.audit.record({
      actorId,
      action: 'channel.content_config_updated',
      targetType: 'channel',
      targetId: String(channel.id),
    });
    return updated;
  }

  // ---------------------------------------------------------------------------
  // Secure One-Time Ownership Transfer & Recovery
  // ---------------------------------------------------------------------------

  /** Owner (or Super Admin) issues a single-use, SHA-256 hashed 15-minute transfer token. */
  async issueTransferToken(
    actorId: number,
    channelId: number,
    targetUserId: number | null = null,
  ): Promise<IssuedChannelToken> {
    const channel = await this.assertOwnerOrSuperAdmin(actorId, channelId);
    if (channel.status === 'archived') {
      throw new DomainError('CONFLICT', 'Cannot transfer an archived channel.');
    }
    if (targetUserId !== null && targetUserId === channel.ownerUserId) {
      throw new DomainError('VALIDATION', 'Target user already owns this channel.');
    }

    await this.tokens.revokeActive(channel.id, 'transfer');
    const rawToken = generateSecureToken('ogt_');
    const tokenHash = await sha256Hex(rawToken);
    const expiresAt = this.clock.now() + TRANSFER_TOKEN_TTL_SECONDS;

    await this.tokens.create({
      channelId: channel.id,
      kind: 'transfer',
      tokenHash,
      issuedBy: actorId,
      targetUserId,
      expiresAt,
    });

    await this.audit.record({
      actorId,
      action: 'channel.transfer_token_issued',
      targetType: 'channel',
      targetId: String(channel.id),
      details: { targetUserId, expiresAt },
    });

    return { rawToken, kind: 'transfer', channel, expiresAt, targetUserId };
  }

  /** Super Admin issues a one-time 30-minute recovery token for an existing channel. */
  async issueAdminRecoveryToken(
    actorId: number,
    channelId: number,
    targetUserId: number | null = null,
  ): Promise<IssuedChannelToken> {
    await this.userMgmt.assertSuperAdmin(actorId);
    const channel = await this.channels.getById(channelId);
    if (!channel) throw new DomainError('NOT_FOUND', `Channel #${channelId} not found.`);

    await this.tokens.revokeActive(channel.id, 'recovery');
    const rawToken = generateSecureToken('ogr_');
    const tokenHash = await sha256Hex(rawToken);
    const expiresAt = this.clock.now() + RECOVERY_TOKEN_TTL_SECONDS;

    await this.tokens.create({
      channelId: channel.id,
      kind: 'recovery',
      tokenHash,
      issuedBy: actorId,
      targetUserId,
      expiresAt,
    });

    await this.audit.record({
      actorId,
      action: 'channel.recovery_token_issued',
      targetType: 'channel',
      targetId: String(channel.id),
      details: { targetUserId, expiresAt },
    });

    return { rawToken, kind: 'recovery', channel, expiresAt, targetUserId };
  }

  /**
   * Self-service recovery for the true Telegram channel `creator` (e.g., if the previous
   * admin who registered the channel left or lost their account).
   * Verifies `status === 'creator'` live via Telegram, then issues a one-time token locked to them.
   */
  async initiateCreatorRecovery(
    claimantUserId: number,
    chatIdentifier: string | number,
  ): Promise<IssuedChannelToken> {
    const claimant = await this.users.getById(claimantUserId);
    if (!claimant || claimant.isBanned) {
      throw new DomainError('FORBIDDEN', 'Account is not allowed to recover channels.');
    }
    const rawId =
      typeof chatIdentifier === 'number' ? String(chatIdentifier) : chatIdentifier.trim();
    if (!VALID_CHAT_INPUT.test(rawId)) {
      throw new DomainError(
        'VALIDATION',
        'Provide a valid @username or numeric -100... channel ID.',
      );
    }

    const chatInfo = await this.fetchTelegramChannel(rawId);
    const channel = await this.channels.getByTelegramChatId(chatInfo.telegramChatId);
    if (!channel) {
      throw new DomainError(
        'NOT_FOUND',
        'This channel is not registered yet. Register it directly instead.',
      );
    }
    if (channel.ownerUserId === claimantUserId) {
      throw new DomainError('CONFLICT', 'You already own this channel.');
    }

    // Must be the true Telegram channel CREATOR (stricter than ordinary admin).
    await this.verifyUserCanManageInTelegram(channel.telegramChatId, claimantUserId, true);
    await this.assertChannelQuota(claimantUserId);

    await this.tokens.revokeActive(channel.id, 'recovery');
    const rawToken = generateSecureToken('ogr_');
    const tokenHash = await sha256Hex(rawToken);
    const expiresAt = this.clock.now() + CREATOR_RECOVERY_TTL_SECONDS;

    await this.tokens.create({
      channelId: channel.id,
      kind: 'recovery',
      tokenHash,
      issuedBy: claimantUserId,
      targetUserId: claimantUserId,
      expiresAt,
    });

    await this.audit.record({
      actorId: claimantUserId,
      action: 'channel.creator_recovery_initiated',
      targetType: 'channel',
      targetId: String(channel.id),
      details: { previousOwnerId: channel.ownerUserId },
    });

    return { rawToken, kind: 'recovery', channel, expiresAt, targetUserId: claimantUserId };
  }

  /**
   * Atomically redeem a one-time transfer (`ogt_...`) or recovery (`ogr_...`) token.
   * Performs live Telegram permission & plan quota checks BEFORE atomically consuming the token.
   */
  async redeemOwnershipToken(
    claimantUserId: number,
    rawToken: string,
  ): Promise<OwnershipTransferResult> {
    const claimant = await this.users.getById(claimantUserId);
    if (!claimant || claimant.isBanned) {
      throw new DomainError('FORBIDDEN', 'Account is not allowed to claim channel ownership.');
    }

    const trimmed = rawToken.trim();
    if (!trimmed.startsWith('ogt_') && !trimmed.startsWith('ogr_')) {
      throw new DomainError('VALIDATION', 'Invalid ownership token format.');
    }

    const tokenHash = await sha256Hex(trimmed);
    const preview = await this.tokens.getByHash(tokenHash);
    if (
      !preview ||
      preview.consumedAt !== null ||
      preview.revokedAt !== null ||
      preview.expiresAt <= this.clock.now()
    ) {
      throw new DomainError('CONFLICT', 'Token is invalid, expired, or has already been used.');
    }
    if (preview.targetUserId !== null && preview.targetUserId !== claimantUserId) {
      throw new DomainError('FORBIDDEN', 'This token is locked to a different Telegram account.');
    }

    const channel = await this.channels.getById(preview.channelId);
    if (!channel) throw new DomainError('NOT_FOUND', 'Channel no longer exists.');
    if (channel.ownerUserId === claimantUserId) {
      throw new DomainError('CONFLICT', 'You already own this channel.');
    }

    // Enforce recipient's channel quota and live Telegram admin/creator status
    await this.assertChannelQuota(claimantUserId);
    const requireCreator = preview.kind === 'recovery' && preview.issuedBy === claimantUserId;
    await this.verifyUserCanManageInTelegram(
      channel.telegramChatId,
      claimantUserId,
      requireCreator,
    );

    // Atomic single-statement token consumption prevents double-redemption races!
    const consumed = await this.tokens.consumeByHashAtomic(tokenHash, claimantUserId);
    if (!consumed) {
      throw new DomainError('CONFLICT', 'Token is invalid, expired, or has already been used.');
    }

    const previousOwnerId = channel.ownerUserId;
    const updated = (await this.channels.setOwner(
      channel.id,
      claimantUserId,
      channel.status === 'archived' ? 'active' : undefined,
    ))!;
    // Invalidate any other pending tokens on this channel.
    await this.tokens.revokeActive(channel.id);

    if (claimant.role === 'user') {
      await this.users.setRole(claimantUserId, 'channel_admin');
    }

    await this.audit.record({
      actorId: claimantUserId,
      action:
        consumed.kind === 'recovery'
          ? 'channel.ownership_recovered'
          : 'channel.ownership_transferred',
      targetType: 'channel',
      targetId: String(channel.id),
      details: { previousOwnerId, newOwnerId: claimantUserId, tokenId: consumed.id },
    });

    return {
      channel: updated,
      previousOwnerId,
      newOwnerId: claimantUserId,
      kind: consumed.kind,
    };
  }

  async revokeActiveTokens(actorId: number, channelId: number): Promise<number> {
    const channel = await this.assertOwnerOrSuperAdmin(actorId, channelId);
    const count = await this.tokens.revokeActive(channel.id);
    if (count > 0) {
      await this.audit.record({
        actorId,
        action: 'channel.tokens_revoked',
        targetType: 'channel',
        targetId: String(channel.id),
        details: { revokedCount: count },
      });
    }
    return count;
  }

  async stats(): Promise<Record<ChannelStatus, number>> {
    return this.channels.countByStatus();
  }

  async pruneExpiredTokens(): Promise<number> {
    return this.tokens.pruneExpired();
  }

  // ---------------------------------------------------------------------------
  // Internal Verification Helpers
  // ---------------------------------------------------------------------------

  private async assertOwnerOrSuperAdmin(actorId: number, channelId: number): Promise<Channel> {
    const actor = await this.users.getById(actorId);
    if (!actor || actor.isBanned) {
      throw new DomainError('FORBIDDEN', 'Account is not authorized.');
    }
    const channel = await this.channels.getById(channelId);
    if (!channel) throw new DomainError('NOT_FOUND', `Channel #${channelId} not found.`);
    if (channel.ownerUserId !== actorId && actor.role !== 'super_admin') {
      throw new DomainError('FORBIDDEN', 'You do not have permission to manage this channel.');
    }
    return channel;
  }

  private async assertChannelQuota(userId: number): Promise<void> {
    const [ent, currentCount] = await Promise.all([
      this.plans.getUserEntitlements(userId),
      this.channels.countNonArchivedByOwner(userId),
    ]);
    if (!ent.hasActivePlan || currentCount >= ent.plan.maxChannels) {
      throw new DomainError(
        'LIMIT_EXCEEDED',
        ent.hasActivePlan
          ? `Your plan (${ent.plan.nameEn}) allows up to ${ent.plan.maxChannels} channel(s). Upgrade your plan or archive an existing channel first.`
          : 'You do not have an active subscription plan. Send /subscribe to view available plans.',
        {
          limitKind: 'channels',
          used: currentCount,
          limit: ent.hasActivePlan ? ent.plan.maxChannels : 0,
          planName: ent.plan.nameEn,
          hasActivePlan: ent.hasActivePlan,
        },
      );
    }
  }

  private async fetchTelegramChannel(chatId: string): Promise<{
    telegramChatId: number;
    title: string;
    username: string | null;
    linkedChatId: number | null;
  }> {
    try {
      const chat = await this.api.call('getChat', { chat_id: chatId });
      if (chat.type !== 'channel') {
        throw new DomainError(
          'VALIDATION',
          'Only Telegram channels are supported (groups and private chats cannot be registered as channels).',
        );
      }
      return {
        telegramChatId: chat.id,
        title: ('title' in chat && typeof chat.title === 'string' && chat.title) || chatId,
        username: 'username' in chat && typeof chat.username === 'string' ? chat.username : null,
        linkedChatId:
          'linked_chat_id' in chat && typeof chat.linked_chat_id === 'number'
            ? chat.linked_chat_id
            : null,
      };
    } catch (err) {
      if (err instanceof DomainError) throw err;
      const msg = err instanceof TelegramApiError ? err.description : String(err);
      this.logger.warn('channel.get_chat_failed', { chatId, error: msg });
      throw new DomainError(
        'VALIDATION',
        `Cannot access channel ${chatId}: ${msg}. Make sure the bot has been added to the channel as an administrator.`,
      );
    }
  }

  private async verifyUserCanManageInTelegram(
    telegramChatId: number,
    userId: number,
    requireCreator: boolean,
  ): Promise<void> {
    let member: ChatMember;
    try {
      member = await this.api.call('getChatMember', {
        chat_id: telegramChatId,
        user_id: userId,
      });
    } catch (err) {
      const msg = err instanceof TelegramApiError ? err.description : String(err);
      throw new DomainError(
        'FORBIDDEN',
        `Could not verify your membership in this channel: ${msg}`,
      );
    }
    const rights = hasChannelAdminRights(member);
    if (requireCreator && !rights.isCreator) {
      throw new DomainError(
        'FORBIDDEN',
        'Self-service recovery requires you to be the Telegram channel creator.',
      );
    }
    if (!rights.canManage) {
      throw new DomainError(
        'FORBIDDEN',
        'You must be the channel creator or an administrator with "Post Messages" permission.',
      );
    }
  }

  private async verifyBotPermissionsInTelegram(telegramChatId: number): Promise<{
    canPost: boolean;
    canEdit: boolean;
    canDelete: boolean;
  }> {
    const botId = await this.getBotId();
    let member: ChatMember;
    try {
      member = await this.api.call('getChatMember', {
        chat_id: telegramChatId,
        user_id: botId,
      });
    } catch (err) {
      const msg = err instanceof TelegramApiError ? err.description : String(err);
      throw new DomainError(
        'VALIDATION',
        `Could not verify bot permissions in channel: ${msg}. Add the bot as an administrator first.`,
      );
    }
    const rights = extractBotRights(member);
    if (!rights.isAdmin || !rights.canPost) {
      throw new DomainError(
        'VALIDATION',
        'The bot must be an administrator in this channel with "Post Messages" permission enabled.',
      );
    }
    return { canPost: rights.canPost, canEdit: rights.canEdit, canDelete: rights.canDelete };
  }

  private async getBotId(): Promise<number> {
    if (this.botIdCache !== null) return this.botIdCache;
    const me = await this.api.call('getMe');
    this.botIdCache = me.id;
    return me.id;
  }
}
