import type {
  CallbackQuery,
  ChatMemberUpdated,
  Message,
  PreCheckoutQuery,
  User as TgUser,
} from '@grammyjs/types';
import { formatUnexpectedErrorForUser, localizeDomainError } from '../i18n/error-localizer.js';
import {
  ALL_MESSAGE_KEYS,
  createTranslator,
  isSupportedLocale,
  type Locale,
  resolveLocale,
  type Translator,
} from '../i18n/index.js';
import type { JobQueue } from '../jobs/queue.js';
import type { Clock, KvStore, Logger } from '../ports.js';
import type { AiService } from '../services/ai.js';
import { type ArticleLinkService, paginateArticleHtml } from '../services/articles.js';
import type { BillingService } from '../services/billing.js';
import type { BroadcastService } from '../services/broadcasts.js';
import type { ChannelService } from '../services/channels.js';
import { DomainError } from '../services/errors.js';
import type { MandatoryChannelService } from '../services/mandatory-channels.js';
import type { OpsService } from '../services/ops.js';
import type { PipelineService } from '../services/pipeline.js';
import type { PlanService } from '../services/plans.js';
import type { PlatformSettingsService } from '../services/platform-settings.js';
import type { PromoService } from '../services/promos.js';
import type { QaService } from '../services/qa.js';
import type { ReferralService } from '../services/referrals.js';
import type { SourceService } from '../services/sources.js';
import type { SupportService } from '../services/support.js';
import type { UiTextService } from '../services/ui-texts.js';
import type { UserManagementService } from '../services/user-management.js';
import type { WalletService } from '../services/wallet.js';
import type { LocaleScope } from '../storage/phase1-repositories.js';
import type { AuditRepository, User, UserRepository, UserRole } from '../storage/repositories.js';
import type { BotApi } from '../telegram/api.js';
import { escapeHtml } from '../telegram/html.js';
import { AiBotHandlers } from './ai-handlers.js';
import { BillingBotHandlers } from './billing-handlers.js';
import { ChannelBotHandlers, extractForwardedChannelId } from './channel-handlers.js';
import { type DialogState, DialogStore } from './dialog.js';
import { OpsBotHandlers } from './ops-handlers.js';
import { inlineButton, PanelManager, type ScreenView } from './panel.js';
import { PipelineBotHandlers } from './pipeline-handlers.js';
import { QaBotHandlers } from './qa-handlers.js';
import {
  decodeTicketFilter,
  decodeUserFilter,
  formatScope,
  renderAdminAudit,
  renderAdminDashboard,
  renderAdminMandatoryDetail,
  renderAdminMandatoryList,
  renderAdminTextDetail,
  renderAdminTextsList,
  renderAdminTicketDetail,
  renderAdminTicketsList,
  renderAdminUserDetail,
  renderAdminUserSearchResults,
  renderAdminUsersList,
  renderMandatoryScopePicker,
} from './screens/admin-screens.js';
import { planDisplayName, renderPaySupport } from './screens/billing-screens.js';
import {
  renderAccount,
  renderArticlePage,
  renderHelp,
  renderHome,
  renderMandatoryGate,
  renderNotice,
  renderOnboarding,
  renderPlanLimitNotice,
  renderPrompt,
  renderSettings,
  renderUserSupportList,
  renderUserTicketDetail,
  renderWelcomeCreatePanel,
} from './screens/user-screens.js';
import { SourceBotHandlers } from './source-handlers.js';

export interface BotContext {
  api: BotApi;
  users: UserRepository;
  audit: AuditRepository;
  jobs: JobQueue;
  kv: KvStore;
  clock: Clock;
  logger: Logger;
  superAdminIds: ReadonlySet<number>;
  userMgmt: UserManagementService;
  support: SupportService;
  mandatoryChannels: MandatoryChannelService;
  uiTexts: UiTextService;
  platformSettings: PlatformSettingsService;
  plans: PlanService;
  wallet: WalletService;
  promos: PromoService;
  referrals: ReferralService;
  billing: BillingService;
  channels: ChannelService;
  sources: SourceService;
  ai: AiService;
  pipeline: PipelineService;
  qa: QaService;
  articles: ArticleLinkService;
  broadcasts: BroadcastService;
  ops: OpsService;
}

export class BotRouter {
  private readonly panel: PanelManager;
  private readonly dialogs: DialogStore;
  private readonly billingHandlers: BillingBotHandlers;
  private readonly channelHandlers: ChannelBotHandlers;
  private readonly sourceHandlers: SourceBotHandlers;
  private readonly aiHandlers: AiBotHandlers;
  private readonly pipelineHandlers: PipelineBotHandlers;
  private readonly qaHandlers: QaBotHandlers;
  private readonly opsHandlers: OpsBotHandlers;

  constructor(private readonly ctx: BotContext) {
    this.panel = new PanelManager(ctx.api, ctx.users, ctx.logger);
    this.dialogs = new DialogStore(ctx.kv);
    this.billingHandlers = new BillingBotHandlers({
      api: ctx.api,
      users: ctx.users,
      kv: ctx.kv,
      clock: ctx.clock,
      logger: ctx.logger,
      dialogs: this.dialogs,
      plans: ctx.plans,
      wallet: ctx.wallet,
      promos: ctx.promos,
      referrals: ctx.referrals,
      billing: ctx.billing,
      uiTexts: ctx.uiTexts,
    });
    this.channelHandlers = new ChannelBotHandlers({
      api: ctx.api,
      users: ctx.users,
      logger: ctx.logger,
      dialogs: this.dialogs,
      channels: ctx.channels,
      plans: ctx.plans,
      uiTexts: ctx.uiTexts,
    });
    this.sourceHandlers = new SourceBotHandlers({
      api: ctx.api,
      logger: ctx.logger,
      dialogs: this.dialogs,
      channels: ctx.channels,
      sources: ctx.sources,
    });
    this.aiHandlers = new AiBotHandlers({
      api: ctx.api,
      kv: ctx.kv,
      clock: ctx.clock,
      logger: ctx.logger,
      dialogs: this.dialogs,
      channels: ctx.channels,
      ai: ctx.ai,
    });
    this.pipelineHandlers = new PipelineBotHandlers({
      dialogs: this.dialogs,
      pipeline: ctx.pipeline,
      api: ctx.api,
      kv: ctx.kv,
    });
    this.qaHandlers = new QaBotHandlers({
      api: ctx.api,
      dialogs: this.dialogs,
      channels: ctx.channels,
      qa: ctx.qa,
    });
    this.opsHandlers = new OpsBotHandlers({
      dialogs: this.dialogs,
      broadcasts: ctx.broadcasts,
      ops: ctx.ops,
    });
  }

  async handlePreCheckoutQuery(query: PreCheckoutQuery): Promise<void> {
    await this.ctx.billing.handlePreCheckoutQuery(query);
  }

  async handleMyChatMember(update: ChatMemberUpdated): Promise<void> {
    await this.channelHandlers.handleMyChatMemberUpdate(update);
  }

  async handleMessage(message: Message): Promise<void> {
    if (message.chat.type === 'supergroup' || message.chat.type === 'group') {
      await this.ctx.qa.handleGroupMessage(message);
      return;
    }
    if (message.chat.type !== 'private' || !message.from || message.from.is_bot) return;

    const user = await this.syncUser(message.from);
    const locale = resolveLocale(user.locale, user.languageCode);
    const tr = await this.translator(locale);

    // Telegram Stars successful_payment must always be processed idempotently.
    if (message.successful_payment) {
      const outcome = await this.ctx.billing.handleSuccessfulPayment(
        user.id,
        message.successful_payment,
      );
      if (!outcome.duplicate) {
        if (outcome.referralReward) {
          await this.billingHandlers.notifyReferrer(
            outcome.referralReward.referrerId,
            outcome.referralReward.rewardAmount,
          );
        }
        let noticeText: string;
        if (outcome.order.kind === 'plan_purchase' && outcome.order.planId !== null) {
          const plan = await this.ctx.plans.getPlan(outcome.order.planId);
          noticeText = tr('payment_success_plan', { planName: planDisplayName(plan, locale) });
        } else {
          const balance = await this.ctx.wallet.getBalance(user.id);
          noticeText = tr('payment_success_topup', {
            amount: outcome.order.finalAmount,
            balance,
          });
        }
        await this.panel.render(user, message.chat.id, renderNotice(noticeText, tr), {
          mode: 'fresh',
        });
      }
      return;
    }

    if (user.isBanned) {
      await this.ctx.api.call('sendMessage', {
        chat_id: message.chat.id,
        text: tr('banned_notice', { reason: user.banReason ?? tr('banned_no_reason') }),
        parse_mode: 'HTML',
      });
      return;
    }

    const text = (message.text ?? '').trim();
    const command = parseCommand(text);

    // Scenario A: Direct article deep-link (`/start art_<token>`) — deliver immediately without forcing onboarding.
    if (command === 'start') {
      const startParam = text.split(/\s+/)[1];
      if (startParam?.startsWith('art_')) {
        await this.handleArticleDeepLink(user, message.chat.id, startParam.slice(4), locale, tr);
        return;
      }
      if (startParam) {
        await this.ctx.referrals.attributeFromStartParam(user.id, startParam);
      }
    }

    // Language onboarding comes first for normal panel interaction so locale-specific mandatory channels apply.
    if (user.locale === null) {
      await this.dialogs.clear(user.id);
      await this.panel.render(user, message.chat.id, renderOnboarding(tr), {
        mode: 'fresh',
        preservePrevious: true,
      });
      return;
    }

    // Mandatory channel membership gate (super admins automatically bypass).
    const mship = await this.ctx.mandatoryChannels.checkMembership(user, locale);
    if (!mship.ok) {
      await this.dialogs.clear(user.id);
      await this.panel.render(user, message.chat.id, renderMandatoryGate(tr, mship.missing), {
        mode: 'fresh',
        preservePrevious: true,
      });
      return;
    }

    if (command === 'cancel') {
      const existing = await this.dialogs.get(user.id);
      await this.dialogs.clear(user.id);
      const isAdminDialog = existing?.kind.startsWith('admin_') && user.role === 'super_admin';
      const view = isAdminDialog
        ? await this.buildAdminDashboard(tr)
        : await this.renderEntryScreen(user, tr);
      await this.panel.render(user, message.chat.id, view, { mode: 'fresh' });
      return;
    }

    if (command !== null) {
      await this.dialogs.clear(user.id);
      switch (command) {
        case 'start':
        case 'menu':
          // Never close/delete the previous menu when user runs /start again!
          await this.panel.render(user, message.chat.id, await this.renderEntryScreen(user, tr), {
            mode: 'fresh',
            preservePrevious: true,
          });
          return;
        case 'create': {
          const view = await this.handleCreatePanelCommand(user, tr);
          await this.panel.render(user, message.chat.id, view, { mode: 'fresh' });
          return;
        }
        case 'channels': {
          const view = await this.channelHandlers.renderMyChannels(user.id, 1, tr);
          await this.panel.render(user, message.chat.id, view, { mode: 'fresh' });
          return;
        }
        case 'transfer': {
          const view = await this.channelHandlers.renderTransferHub(user.id, tr);
          await this.panel.render(user, message.chat.id, view, { mode: 'fresh' });
          return;
        }
        case 'subscribe': {
          const view = await this.billingHandlers.renderHub(user, locale, tr);
          await this.panel.render(user, message.chat.id, view, { mode: 'fresh' });
          return;
        }
        case 'profile':
          await this.panel.render(user, message.chat.id, renderAccount(user, locale, tr), {
            mode: 'fresh',
          });
          return;
        case 'lang':
          await this.panel.render(user, message.chat.id, renderSettings(locale, tr), {
            mode: 'fresh',
          });
          return;
        case 'help':
          await this.panel.render(user, message.chat.id, renderHelp(tr), { mode: 'fresh' });
          return;
        case 'paysupport':
          await this.panel.render(user, message.chat.id, renderPaySupport(tr), { mode: 'fresh' });
          return;
        case 'support': {
          const list = await this.ctx.support.listUserTickets(user.id, 1);
          await this.panel.render(user, message.chat.id, renderUserSupportList(list, tr), {
            mode: 'fresh',
          });
          return;
        }
        case 'admin': {
          const view =
            user.role === 'super_admin'
              ? await this.buildAdminDashboard(tr)
              : await this.renderEntryScreen(user, tr);
          await this.panel.render(user, message.chat.id, view, { mode: 'fresh' });
          return;
        }
        default:
          await this.panel.render(user, message.chat.id, await this.renderEntryScreen(user, tr), {
            mode: 'fresh',
          });
          return;
      }
    }

    // Stateful text, receipt media, or forwarded channel message input for active dialog prompts.
    const dialog = await this.dialogs.get(user.id);
    const hasReceiptMedia =
      dialog?.kind === 'billing_receipt_submit' &&
      Boolean(message.caption || message.photo?.length || message.document);
    const hasForwardedChannel =
      (dialog?.kind === 'channel_register' || dialog?.kind === 'channel_recover_creator') &&
      extractForwardedChannelId(message) !== null;
    if (dialog && (text.length > 0 || hasReceiptMedia || hasForwardedChannel)) {
      await this.handleDialogInput(user, message.chat.id, message, text, dialog, locale, tr);
      return;
    }

    // Avoid flooding on stray messages: refresh existing panel in place.
    await this.panel.render(user, message.chat.id, await this.renderEntryScreen(user, tr), {
      mode: 'edit',
    });
  }

  async handleCallbackQuery(query: CallbackQuery): Promise<void> {
    if (!query.from || query.from.is_bot) return;
    const chatId = query.message?.chat.id ?? query.from.id;
    const messageId = query.message?.message_id;

    const user = await this.syncUser(query.from);
    let locale = resolveLocale(user.locale, user.languageCode);
    let tr = await this.translator(locale);

    if (user.isBanned) {
      await this.answerCallback(query.id, tr('banned_no_reason'), true);
      return;
    }

    const data = query.data ?? '';
    if (data === 'noop') {
      await this.answerCallback(query.id);
      return;
    }

    const parts = data.split(':');
    const route = parts[0] ?? '';

    // Scenario A article pagination is always accessible without forcing panel onboarding.
    if (route === 'art' && parts[1] === 'p') {
      await this.handleArticlePageCallback(query, user, chatId, messageId, parts, locale, tr);
      return;
    }

    // Onboarding & language switching are always allowed.
    if (route === 'lang' && isSupportedLocale(parts[1])) {
      await this.dialogs.clear(user.id);
      await this.ctx.users.setLocale(user.id, parts[1]);
      locale = parts[1];
      tr = await this.translator(locale);
      const updatedUser: User = { ...user, locale };
      await this.ctx.audit.record({
        actorId: user.id,
        action: 'user.set_locale',
        targetType: 'user',
        targetId: String(user.id),
        details: { locale },
      });
      await this.answerCallback(query.id, tr('lang_saved'));

      const mship = await this.ctx.mandatoryChannels.checkMembership(updatedUser, locale);
      const nextView = mship.ok
        ? await this.renderEntryScreen(updatedUser, tr)
        : renderMandatoryGate(tr, mship.missing);
      await this.panel.render(updatedUser, chatId, nextView, {
        mode: 'edit',
        callbackMessageId: messageId,
      });
      return;
    }

    if (user.locale === null) {
      await this.answerCallback(query.id);
      await this.panel.render(user, chatId, renderOnboarding(tr), {
        mode: 'edit',
        callbackMessageId: messageId,
      });
      return;
    }

    // Explicit live re-verification of mandatory channels.
    if (route === 'mship' && parts[1] === 'check') {
      const mship = await this.ctx.mandatoryChannels.checkMembership(user, locale, {
        bypassCache: true,
      });
      if (!mship.ok) {
        await this.answerCallback(query.id, tr('mship_still_missing'), true);
        await this.panel.render(user, chatId, renderMandatoryGate(tr, mship.missing), {
          mode: 'edit',
          callbackMessageId: messageId,
        });
        return;
      }
      await this.answerCallback(query.id, tr('mship_verified'));
      await this.panel.render(user, chatId, await this.renderEntryScreen(user, tr), {
        mode: 'edit',
        callbackMessageId: messageId,
      });
      return;
    }

    // Enforce mandatory membership before normal interaction.
    const mship = await this.ctx.mandatoryChannels.checkMembership(user, locale);
    if (!mship.ok) {
      await this.answerCallback(query.id, tr('mship_still_missing'), true);
      await this.panel.render(user, chatId, renderMandatoryGate(tr, mship.missing), {
        mode: 'edit',
        callbackMessageId: messageId,
      });
      return;
    }

    // Any callback navigation clears pending text prompts unless it explicitly starts a new one.
    const keepDialog =
      (route === 'sup' && (parts[1] === 'n' || parts[1] === 'r')) ||
      (route === 'bil' && (parts[1] === 'prm' || parts[1] === 'topc' || parts[1] === 'subr')) ||
      (route === 'ch' &&
        (parts[1] === 'add' ||
          parts[1] === 'clm' ||
          parts[1] === 'rec' ||
          parts[1] === 'lg' ||
          parts[1] === 'st' ||
          parts[1] === 'tz' ||
          parts[1] === 'qh' ||
          parts[1] === 'tp' ||
          parts[1] === 'sg' ||
          parts[1] === 'pr')) ||
      (route === 'src' && (parts[1] === 'ak' || parts[1] === 'c' || parts[1] === 'k')) ||
      (route === 'ai' &&
        (parts[1] === 'a' ||
          parts[1] === 'ap' ||
          parts[1] === 'rn' ||
          parts[1] === 'bu' ||
          parts[1] === 'ak' ||
          parts[1] === 'bs' ||
          parts[1] === 'ma')) ||
      (route === 'pip' && parts[1] === 'ed') ||
      (route === 'qa' && (parts[1] === 'pr' || parts[1] === 'tst')) ||
      ((route === 'adm' || route === 'admin') &&
        (parts[1] === 'us' ||
          parts[1] === 'ub' ||
          parts[1] === 'uw' ||
          parts[1] === 'tr' ||
          parts[1] === 'mas' ||
          parts[1] === 'xe' ||
          parts[1] === 'pa' ||
          parts[1] === 'paw' ||
          parts[1] === 'pe' ||
          parts[1] === 'pf' ||
          parts[1] === 'pra' ||
          parts[1] === 'rcx' ||
          parts[1] === 'rcif' ||
          parts[1] === 'rcie' ||
          parts[1] === 'bca'));
    if (!keepDialog) {
      await this.dialogs.clear(user.id);
    }

    let view: ScreenView | null = null;
    let toast: string | undefined;
    let alert = false;

    try {
      switch (route) {
        case 'onb': {
          if (parts[1] === 'create') {
            const init = await this.ctx.plans.initializeUserPanel(user.id);
            toast = init.freePlanAssigned
              ? tr('panel_created_free_toast')
              : init.initializedNow && !init.hasActivePlan
                ? tr('panel_created_no_free_note')
                : tr('panel_created_toast');
            view = await this.channelHandlers.renderMyChannels(user.id, 1, tr);
          } else {
            view = await this.renderEntryScreen(user, tr);
          }
          break;
        }
        case 'cancel':
          toast = tr('dialog_cancelled');
          view = await this.renderEntryScreen(user, tr);
          break;
        case 'home':
          view = await this.renderEntryScreen(user, tr);
          break;
        case 'account':
          view = renderAccount(user, locale, tr);
          break;
        case 'settings':
          view = renderSettings(locale, tr);
          break;
        case 'help':
          view = renderHelp(tr);
          break;
        case 'channels':
          view = await this.channelHandlers.renderMyChannels(user.id, 1, tr);
          break;
        case 'ch': {
          const res = await this.channelHandlers.handleUserChannelCallback(user, parts, tr);
          view = res.view;
          toast = res.toast;
          alert = res.alert ?? false;
          break;
        }
        case 'src': {
          const res = await this.sourceHandlers.handleCallback(user, parts, tr);
          view = res.view;
          toast = res.toast;
          alert = res.alert ?? false;
          break;
        }
        case 'ai': {
          const res = await this.aiHandlers.handleCallback(user, parts, tr);
          view = res.view;
          toast = res.toast;
          alert = res.alert ?? false;
          break;
        }
        case 'pip': {
          const res = await this.pipelineHandlers.handleCallback(user, parts, tr, chatId);
          view = res.view;
          toast = res.toast;
          alert = res.alert ?? false;
          break;
        }
        case 'qa': {
          const res = await this.qaHandlers.handleCallback(user, parts, tr);
          view = res.view;
          toast = res.toast;
          alert = res.alert ?? false;
          break;
        }
        case 'sub':
          view = await this.billingHandlers.renderHub(user, locale, tr);
          break;
        case 'bil': {
          const res = await this.billingHandlers.handleUserBillingCallback(
            user,
            chatId,
            parts,
            locale,
            tr,
          );
          view = res.view;
          toast = res.toast;
          alert = res.alert ?? false;
          break;
        }
        case 'sup': {
          const res = await this.handleSupportCallback(user, parts, tr);
          view = res.view;
          toast = res.toast;
          alert = res.alert ?? false;
          break;
        }
        case 'adm':
        case 'admin': {
          if (user.role !== 'super_admin') {
            toast = tr('admin_denied');
            alert = true;
            view = await this.renderEntryScreen(user, tr);
            break;
          }
          const res = await this.handleAdminCallback(user, parts, locale, tr);
          view = res.view;
          toast = res.toast;
          alert = res.alert ?? false;
          break;
        }
        default:
          toast = tr('unknown_action');
          view = await this.renderEntryScreen(user, tr);
      }
    } catch (err) {
      if (err instanceof DomainError) {
        if (isPlanLimitError(err)) {
          const reason = formatPlanLimitReason(err, tr);
          const backCb =
            route === 'ch' || route === 'src' || route === 'ai' || route === 'qa'
              ? 'ch:l:1'
              : 'home';
          view = renderPlanLimitNotice(reason, tr, backCb);
          toast = undefined;
          alert = false;
        } else {
          const localized = localizeDomainError(err, tr, locale, {
            isSuperAdmin: user.role === 'super_admin',
          });
          const isHtmlAdminNotice =
            typeof err.details?.errorKey === 'string' &&
            err.details.errorKey.startsWith('encryption_') &&
            user.role === 'super_admin';
          if (isHtmlAdminNotice) {
            view = renderNotice(localized, tr);
            toast = localized.replace(/<[^>]+>/g, '').slice(0, 190);
            alert = true;
          } else {
            toast = localized.replace(/<[^>]+>/g, '').slice(0, 195);
            alert = true;
          }
        }
      } else {
        this.ctx.logger.error('callback.error', {
          userId: user.id,
          data,
          error: err instanceof Error ? err.message : String(err),
        });
        toast = formatUnexpectedErrorForUser(err, locale).slice(0, 195);
        alert = true;
      }
    }

    await this.answerCallback(query.id, toast, alert);
    if (view) {
      await this.panel.render(user, chatId, view, {
        mode: 'edit',
        callbackMessageId: messageId,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Support Callbacks
  // ---------------------------------------------------------------------------

  private async handleSupportCallback(
    user: User,
    parts: string[],
    tr: Translator,
  ): Promise<{ view: ScreenView; toast?: string; alert?: boolean }> {
    const action = parts[1];
    switch (action) {
      case 'l': {
        const page = parsePositiveInt(parts[2], 1);
        const list = await this.ctx.support.listUserTickets(user.id, page);
        return { view: renderUserSupportList(list, tr) };
      }
      case 'n': {
        await this.dialogs.set(user.id, { kind: 'support_subject' });
        return { view: renderPrompt(tr('support_prompt_subject'), tr, 'sup:l:1') };
      }
      case 'v': {
        const id = parsePositiveInt(parts[2], 0);
        const thread = await this.ctx.support.getUserTicket(user.id, id);
        return { view: renderUserTicketDetail(thread.ticket, thread.messages, tr) };
      }
      case 'r': {
        const id = parsePositiveInt(parts[2], 0);
        const thread = await this.ctx.support.getUserTicket(user.id, id);
        if (thread.ticket.status === 'closed') {
          return {
            view: renderUserTicketDetail(thread.ticket, thread.messages, tr),
            toast: tr('support_closed', { id }),
            alert: true,
          };
        }
        await this.dialogs.set(user.id, { kind: 'support_reply', ticketId: id });
        return { view: renderPrompt(tr('support_prompt_reply', { id }), tr, `sup:v:${id}`) };
      }
      case 'c': {
        const id = parsePositiveInt(parts[2], 0);
        await this.ctx.support.closeAsUser(user.id, id);
        const thread = await this.ctx.support.getUserTicket(user.id, id);
        return {
          view: renderUserTicketDetail(thread.ticket, thread.messages, tr),
          toast: tr('support_closed', { id }),
        };
      }
      default: {
        const list = await this.ctx.support.listUserTickets(user.id, 1);
        return { view: renderUserSupportList(list, tr) };
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Super Admin Callbacks
  // ---------------------------------------------------------------------------

  private async handleAdminCallback(
    user: User,
    parts: string[],
    locale: Locale,
    tr: Translator,
  ): Promise<{ view: ScreenView; toast?: string; alert?: boolean }> {
    const billingRes = await this.billingHandlers.handleAdminBillingCallback(
      user,
      parts,
      locale,
      tr,
    );
    if (billingRes) return billingRes;
    const channelRes = await this.channelHandlers.handleAdminChannelCallback(user, parts, tr);
    if (channelRes) return channelRes;
    const opsRes = await this.opsHandlers.handleAdminCallback(user, parts, tr);
    if (opsRes) return opsRes;

    const action = parts[1] ?? 'home';
    switch (action) {
      case 'home':
        return { view: await this.buildAdminDashboard(tr) };

      case 'auto': {
        const cur = await this.ctx.platformSettings.isGlobalAutomationEnabled();
        await this.ctx.platformSettings.setGlobalAutomation(user.id, !cur);
        return {
          view: await this.buildAdminDashboard(tr),
          toast: tr('admin_automation_toggled'),
        };
      }

      case 'ping': {
        const jobId = await this.ctx.jobs.enqueue(
          'system.ping',
          { requestedBy: user.id },
          { priority: 10 },
        );
        await this.ctx.audit.record({
          actorId: user.id,
          action: 'admin.enqueue_ping',
          targetType: 'job',
          targetId: jobId === null ? null : String(jobId),
        });
        return {
          view: await this.buildAdminDashboard(tr),
          toast: tr('admin_test_job_enqueued', { id: jobId ?? 0 }),
        };
      }

      case 'audit':
      case 'aud': {
        const page = parsePositiveInt(parts[2], 1);
        const res = await this.ctx.audit.listPage(page, 10);
        return { view: renderAdminAudit(res, tr) };
      }

      // --- Users ---
      case 'ul': {
        const filter = decodeUserFilter(parts[2]);
        const page = parsePositiveInt(parts[3], 1);
        const res = await this.ctx.userMgmt.listUsers(user.id, filter, page);
        return { view: renderAdminUsersList(filter, res, tr) };
      }
      case 'us': {
        await this.dialogs.set(user.id, { kind: 'admin_user_search' });
        return { view: renderPrompt(tr('admin_user_search_prompt'), tr, 'adm:ul:a:1') };
      }
      case 'uv': {
        const uid = parsePositiveInt(parts[2], 0);
        const [target, balance] = await Promise.all([
          this.ctx.userMgmt.inspectUser(user.id, uid),
          this.ctx.wallet.getBalance(uid),
        ]);
        return { view: renderAdminUserDetail(target, tr, balance) };
      }
      case 'ub': {
        const uid = parsePositiveInt(parts[2], 0);
        await this.ctx.userMgmt.inspectUser(user.id, uid);
        await this.dialogs.set(user.id, { kind: 'admin_ban_reason', targetUserId: uid });
        return {
          view: renderPrompt(tr('admin_ban_reason_prompt', { id: uid }), tr, `adm:uv:${uid}`, [
            inlineButton(tr('btn_skip'), `adm:ubs:${uid}`),
          ]),
        };
      }
      case 'ubs': {
        const uid = parsePositiveInt(parts[2], 0);
        const [updated, balance] = await Promise.all([
          this.ctx.userMgmt.banUser(user.id, uid, null),
          this.ctx.wallet.getBalance(uid),
        ]);
        return {
          view: renderAdminUserDetail(updated, tr, balance),
          toast: tr('admin_user_banned_toast'),
        };
      }
      case 'uu': {
        const uid = parsePositiveInt(parts[2], 0);
        const [updated, balance] = await Promise.all([
          this.ctx.userMgmt.unbanUser(user.id, uid),
          this.ctx.wallet.getBalance(uid),
        ]);
        return {
          view: renderAdminUserDetail(updated, tr, balance),
          toast: tr('admin_user_unbanned_toast'),
        };
      }
      case 'ur': {
        const uid = parsePositiveInt(parts[2], 0);
        const role = decodeRoleCode(parts[3]);
        const [updated, balance] = await Promise.all([
          this.ctx.userMgmt.setUserRole(user.id, uid, role),
          this.ctx.wallet.getBalance(uid),
        ]);
        return {
          view: renderAdminUserDetail(updated, tr, balance),
          toast: tr('admin_user_role_toast'),
        };
      }

      // --- Support Tickets ---
      case 'tl': {
        const filter = decodeTicketFilter(parts[2]);
        const page = parsePositiveInt(parts[3], 1);
        const res = await this.ctx.support.listAdminTickets(user.id, filter, page);
        return { view: renderAdminTicketsList(filter, res, tr) };
      }
      case 'tv': {
        const id = parsePositiveInt(parts[2], 0);
        const thread = await this.ctx.support.getAdminTicket(user.id, id);
        return { view: renderAdminTicketDetail(thread.ticket, thread.messages, thread.owner, tr) };
      }
      case 'tr': {
        const id = parsePositiveInt(parts[2], 0);
        await this.ctx.support.getAdminTicket(user.id, id);
        await this.dialogs.set(user.id, { kind: 'admin_ticket_reply', ticketId: id });
        return { view: renderPrompt(tr('support_prompt_reply', { id }), tr, `adm:tv:${id}`) };
      }
      case 'tc': {
        const id = parsePositiveInt(parts[2], 0);
        await this.ctx.support.setStatusAsAdmin(user.id, id, 'closed');
        const thread = await this.ctx.support.getAdminTicket(user.id, id);
        return {
          view: renderAdminTicketDetail(thread.ticket, thread.messages, thread.owner, tr),
          toast: tr('admin_ticket_status_toast'),
        };
      }
      case 'to': {
        const id = parsePositiveInt(parts[2], 0);
        await this.ctx.support.setStatusAsAdmin(user.id, id, 'open');
        const thread = await this.ctx.support.getAdminTicket(user.id, id);
        return {
          view: renderAdminTicketDetail(thread.ticket, thread.messages, thread.owner, tr),
          toast: tr('admin_ticket_status_toast'),
        };
      }

      // --- Mandatory Channels ---
      case 'ml': {
        const page = parsePositiveInt(parts[2], 1);
        const list = await this.ctx.mandatoryChannels.listChannels(user.id, page);
        return { view: renderAdminMandatoryList(list, tr) };
      }
      case 'ma':
        return { view: renderMandatoryScopePicker(tr) };
      case 'mas': {
        const scope = parseLocaleScope(parts[2]);
        await this.dialogs.set(user.id, { kind: 'admin_mship_input', localeScope: scope });
        return {
          view: renderPrompt(
            tr('admin_mship_add_input_prompt', { scope: formatScope(scope, tr) }),
            tr,
            'adm:ml:1',
          ),
        };
      }
      case 'mv': {
        const id = parsePositiveInt(parts[2], 0);
        const ch = await this.ctx.mandatoryChannels.getChannel(user.id, id);
        return { view: renderAdminMandatoryDetail(ch, tr) };
      }
      case 'mt': {
        const id = parsePositiveInt(parts[2], 0);
        const cur = await this.ctx.mandatoryChannels.getChannel(user.id, id);
        const updated = await this.ctx.mandatoryChannels.setActive(user.id, id, !cur.isActive);
        return { view: renderAdminMandatoryDetail(updated, tr) };
      }
      case 'md': {
        const id = parsePositiveInt(parts[2], 0);
        await this.ctx.mandatoryChannels.removeChannel(user.id, id);
        const list = await this.ctx.mandatoryChannels.listChannels(user.id, 1);
        return {
          view: renderAdminMandatoryList(list, tr),
          toast: tr('admin_mship_deleted'),
        };
      }

      // --- Dynamic UI Texts Editor ---
      case 'xl': {
        const targetLocale: Locale = parts[2] === 'fa' ? 'fa' : 'en';
        const filter: 'all' | 'custom' = parts[3] === 'c' ? 'custom' : 'all';
        const page = parsePositiveInt(parts[4], 1);
        const list = await this.ctx.uiTexts.listKeys(user.id, targetLocale, filter, page);
        return { view: renderAdminTextsList(targetLocale, filter, list, tr) };
      }
      case 'xv': {
        const targetLocale: Locale = parts[2] === 'fa' ? 'fa' : 'en';
        const filter: 'all' | 'custom' = parts[3] === 'c' ? 'custom' : 'all';
        const page = parsePositiveInt(parts[4], 1);
        const key = ALL_MESSAGE_KEYS[parsePositiveInt(parts[5], -1)];
        if (!key) throw new DomainError('NOT_FOUND', 'Unknown text key.');
        const entry = await this.ctx.uiTexts.getKeyDetail(user.id, targetLocale, key);
        return { view: renderAdminTextDetail(entry, filter, page, tr) };
      }
      case 'xe': {
        const targetLocale: Locale = parts[2] === 'fa' ? 'fa' : 'en';
        const filter: 'all' | 'custom' = parts[3] === 'c' ? 'custom' : 'all';
        const page = parsePositiveInt(parts[4], 1);
        const key = ALL_MESSAGE_KEYS[parsePositiveInt(parts[5], -1)];
        if (!key) throw new DomainError('NOT_FOUND', 'Unknown text key.');
        const entry = await this.ctx.uiTexts.getKeyDetail(user.id, targetLocale, key);
        await this.dialogs.set(user.id, {
          kind: 'admin_text_edit',
          locale: targetLocale,
          key,
          filter,
          page,
        });
        const placeholders =
          entry.placeholders.length > 0 ? entry.placeholders.map((p) => `{${p}}`).join(', ') : '—';
        return {
          view: renderPrompt(
            tr('admin_text_edit_prompt', {
              key,
              lang: targetLocale.toUpperCase(),
              placeholders,
            }),
            tr,
            `adm:xv:${targetLocale}:${filter === 'custom' ? 'c' : 'a'}:${page}:${parts[5]}`,
          ),
        };
      }
      case 'xr': {
        const targetLocale: Locale = parts[2] === 'fa' ? 'fa' : 'en';
        const filter: 'all' | 'custom' = parts[3] === 'c' ? 'custom' : 'all';
        const page = parsePositiveInt(parts[4], 1);
        const key = ALL_MESSAGE_KEYS[parsePositiveInt(parts[5], -1)];
        if (!key) throw new DomainError('NOT_FOUND', 'Unknown text key.');
        const entry = await this.ctx.uiTexts.resetOverride(user.id, targetLocale, key);
        return {
          view: renderAdminTextDetail(entry, filter, page, tr),
          toast: tr('admin_text_reset_done'),
        };
      }

      default:
        return { view: await this.buildAdminDashboard(tr) };
    }
  }

  // ---------------------------------------------------------------------------
  // Stateful Dialog Text Input Handling
  // ---------------------------------------------------------------------------

  private async handleDialogInput(
    user: User,
    chatId: number,
    message: Message,
    text: string,
    dialog: DialogState,
    locale: Locale,
    tr: Translator,
  ): Promise<void> {
    try {
      const billingView = await this.billingHandlers.handleBillingDialogInput(
        user,
        chatId,
        message,
        dialog,
        locale,
        tr,
      );
      if (billingView) {
        await this.panel.render(user, chatId, billingView, { mode: 'fresh' });
        return;
      }
      const channelView = await this.channelHandlers.handleChannelDialogInput(
        user,
        message,
        dialog,
        tr,
      );
      if (channelView) {
        await this.panel.render(user, chatId, channelView, { mode: 'fresh' });
        return;
      }
      const sourceView = await this.sourceHandlers.handleDialogInput(
        user,
        chatId,
        message,
        dialog,
        tr,
      );
      if (sourceView) {
        await this.panel.render(user, chatId, sourceView, { mode: 'fresh' });
        return;
      }
      const aiView = await this.aiHandlers.handleDialogInput(user, chatId, message, dialog, tr);
      if (aiView) {
        await this.panel.render(user, chatId, aiView, { mode: 'fresh' });
        return;
      }
      const pipView = await this.pipelineHandlers.handleDialogInput(user, message, dialog, tr);
      if (pipView) {
        await this.panel.render(user, chatId, pipView, { mode: 'fresh' });
        return;
      }
      const qaView = await this.qaHandlers.handleDialogInput(user, message, dialog, tr);
      if (qaView) {
        await this.panel.render(user, chatId, qaView, { mode: 'fresh' });
        return;
      }
      const opsView = await this.opsHandlers.handleDialogInput(user, message, dialog, tr);
      if (opsView) {
        await this.panel.render(user, chatId, opsView, { mode: 'fresh' });
        return;
      }

      switch (dialog.kind) {
        case 'support_subject': {
          const subject = text.trim();
          if (subject.length < 3 || subject.length > 120) {
            throw new DomainError('VALIDATION', 'Subject must be between 3 and 120 characters.');
          }
          await this.dialogs.set(user.id, { kind: 'support_body', subject });
          await this.panel.render(
            user,
            chatId,
            renderPrompt(tr('support_prompt_body', { subject }), tr, 'sup:l:1'),
            { mode: 'fresh' },
          );
          return;
        }

        case 'support_body': {
          const ticket = await this.ctx.support.createTicket(user.id, dialog.subject, text);
          await this.dialogs.clear(user.id);
          const thread = await this.ctx.support.getUserTicket(user.id, ticket.id);
          await this.panel.render(
            user,
            chatId,
            renderUserTicketDetail(
              thread.ticket,
              thread.messages,
              tr,
              tr('support_created', { id: ticket.id }),
            ),
            { mode: 'fresh' },
          );
          return;
        }

        case 'support_reply': {
          await this.ctx.support.replyAsUser(user.id, dialog.ticketId, text);
          await this.dialogs.clear(user.id);
          const thread = await this.ctx.support.getUserTicket(user.id, dialog.ticketId);
          await this.panel.render(
            user,
            chatId,
            renderUserTicketDetail(thread.ticket, thread.messages, tr, tr('support_reply_sent')),
            { mode: 'fresh' },
          );
          return;
        }

        case 'admin_user_search': {
          const results = await this.ctx.userMgmt.searchUsers(user.id, text);
          await this.dialogs.clear(user.id);
          await this.panel.render(user, chatId, renderAdminUserSearchResults(text, results, tr), {
            mode: 'fresh',
          });
          return;
        }

        case 'admin_ban_reason': {
          const [updated, balance] = await Promise.all([
            this.ctx.userMgmt.banUser(user.id, dialog.targetUserId, text),
            this.ctx.wallet.getBalance(dialog.targetUserId),
          ]);
          await this.dialogs.clear(user.id);
          await this.panel.render(user, chatId, renderAdminUserDetail(updated, tr, balance), {
            mode: 'fresh',
          });
          return;
        }

        case 'admin_ticket_reply': {
          const res = await this.ctx.support.replyAsAdmin(user.id, dialog.ticketId, text);
          await this.dialogs.clear(user.id);
          // Notify the ticket owner in their own locale (best effort; never fails admin reply).
          await this.notifyTicketOwner(
            res.owner,
            res.ticket.id,
            res.ticket.subject,
            res.message.body,
          );
          const thread = await this.ctx.support.getAdminTicket(user.id, dialog.ticketId);
          await this.panel.render(
            user,
            chatId,
            renderAdminTicketDetail(thread.ticket, thread.messages, thread.owner, tr),
            { mode: 'fresh' },
          );
          return;
        }

        case 'admin_mship_input': {
          const segments = text.split('|').map((s) => s.trim());
          const chatIdInput = segments[0] ?? '';
          const inviteUrl = segments[1] || undefined;
          const title = segments[2] || undefined;
          const saved = await this.ctx.mandatoryChannels.addChannel(user.id, {
            chatId: chatIdInput,
            inviteUrl,
            title,
            localeScope: dialog.localeScope,
            verifyWithTelegram: true,
          });
          await this.dialogs.clear(user.id);
          await this.panel.render(user, chatId, renderAdminMandatoryDetail(saved, tr), {
            mode: 'fresh',
          });
          return;
        }

        case 'admin_text_edit': {
          const entry = await this.ctx.uiTexts.setOverride(
            user.id,
            dialog.locale,
            dialog.key,
            text,
          );
          await this.dialogs.clear(user.id);
          // Reload translator in case the admin edited a key in their own active locale!
          const freshTr = await this.translator(resolveLocale(user.locale, user.languageCode));
          await this.panel.render(
            user,
            chatId,
            renderAdminTextDetail(entry, dialog.filter, dialog.page, freshTr),
            { mode: 'fresh' },
          );
          return;
        }
      }
    } catch (err) {
      if (err instanceof DomainError) {
        const cancelTarget = dialog.kind.startsWith('admin_') ? 'adm:home' : 'home';
        if (isPlanLimitError(err)) {
          await this.dialogs.clear(user.id);
          const backCb =
            dialog.kind.startsWith('channel_') ||
            dialog.kind.startsWith('source_') ||
            dialog.kind.startsWith('ai_')
              ? 'ch:l:1'
              : 'home';
          await this.panel.render(
            user,
            chatId,
            renderPlanLimitNotice(formatPlanLimitReason(err, tr), tr, backCb),
            { mode: 'fresh' },
          );
          return;
        }
        const localized = localizeDomainError(err, tr, locale, {
          isSuperAdmin: user.role === 'super_admin',
        });
        const isPreformattedHtml =
          typeof err.details?.errorKey === 'string' &&
          err.details.errorKey.startsWith('encryption_') &&
          user.role === 'super_admin';
        if (err.code !== 'VALIDATION') {
          await this.dialogs.clear(user.id);
          await this.panel.render(
            user,
            chatId,
            renderNotice(isPreformattedHtml ? localized : `⚠️ ${escapeHtml(localized)}`, tr),
            {
              mode: 'fresh',
            },
          );
          return;
        }
        await this.panel.render(
          user,
          chatId,
          renderPrompt(tr('validation_error', { error: localized }), tr, cancelTarget),
          { mode: 'fresh' },
        );
        return;
      }
      this.ctx.logger.error('dialog.error', {
        userId: user.id,
        dialogKind: dialog.kind,
        error: err instanceof Error ? err.message : String(err),
      });
      await this.dialogs.clear(user.id);
      const userFacing = formatUnexpectedErrorForUser(err, locale);
      await this.panel.render(user, chatId, renderNotice(escapeHtml(userFacing), tr), {
        mode: 'fresh',
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Scenario A (Deep-Link Article Reader) & Scenario B (Panel Entry / Creation)
  // ---------------------------------------------------------------------------

  private async renderEntryScreen(user: User, tr: Translator): Promise<ScreenView> {
    const initialized = await this.ctx.plans.isUserPanelInitialized(user);
    return initialized ? renderHome(user, tr) : renderWelcomeCreatePanel(user, tr);
  }

  private async handleCreatePanelCommand(user: User, tr: Translator): Promise<ScreenView> {
    const init = await this.ctx.plans.initializeUserPanel(user.id);
    const channelsView = await this.channelHandlers.renderMyChannels(user.id, 1, tr);
    if (!init.initializedNow) {
      return channelsView;
    }
    const banner = init.freePlanAssigned
      ? tr('panel_created_free_toast')
      : init.hasActivePlan
        ? tr('panel_created_toast')
        : tr('panel_created_no_free_note');
    return {
      ...channelsView,
      text: `${banner}\n\n${channelsView.text}`,
    };
  }

  private async handleArticleDeepLink(
    user: User,
    chatId: number,
    rawToken: string,
    locale: Locale,
    tr: Translator,
  ): Promise<void> {
    await this.ctx.api
      .call('sendChatAction', { chat_id: chatId, action: 'typing' })
      .catch(() => undefined);
    const res = await this.ctx.articles.resolveArticleForReader(rawToken, user.id, {
      countView: true,
    });
    if (res.status !== 'ok') {
      const errText =
        res.status === 'expired'
          ? tr('article_expired')
          : res.status === 'unavailable'
            ? tr('article_unavailable')
            : res.status === 'private_denied'
              ? tr('article_private_denied')
              : tr('article_invalid');
      await this.ctx.api.call('sendMessage', {
        chat_id: chatId,
        text: errText,
        parse_mode: 'HTML',
      });
      return;
    }

    const privateNote = res.isPrivateChannel ? tr('article_private_note') : null;
    const paginated = paginateArticleHtml(
      res.article.title,
      res.article.fullBodyHtml,
      res.article.sourceUrl,
      locale,
      { privateChannelNote: privateNote },
    );

    // Best-effort media delivery if the article has an image/video URL (never blocks article text)
    if (
      res.article.mediaUrl &&
      (res.article.mediaType === 'photo' || res.article.mediaType === 'video')
    ) {
      try {
        if (res.article.mediaType === 'photo') {
          await this.ctx.api.call('sendPhoto', {
            chat_id: chatId,
            photo: res.article.mediaUrl,
            caption: escapeHtml(res.article.title.slice(0, 900)),
            parse_mode: 'HTML',
          });
        } else {
          await this.ctx.api.call('sendVideo', {
            chat_id: chatId,
            video: res.article.mediaUrl,
            caption: escapeHtml(res.article.title.slice(0, 900)),
            parse_mode: 'HTML',
          });
        }
      } catch (err) {
        this.ctx.logger.debug('article.media_send_skipped', {
          token: res.article.token,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const view = renderArticlePage({
      token: res.article.token,
      pageText: paginated.pages[0]!,
      page: 1,
      totalPages: paginated.totalPages,
      returnUrl: res.returnUrl,
      tr,
    });

    await this.ctx.api.call('sendMessage', {
      chat_id: chatId,
      text: view.text,
      parse_mode: 'HTML',
      link_preview_options: view.disableWebPagePreview ? { is_disabled: true } : undefined,
      reply_markup:
        view.keyboard && view.keyboard.length > 0 ? { inline_keyboard: view.keyboard } : undefined,
    });
  }

  private async handleArticlePageCallback(
    query: CallbackQuery,
    user: User,
    chatId: number,
    messageId: number | undefined,
    parts: string[],
    locale: Locale,
    tr: Translator,
  ): Promise<void> {
    const rawToken = parts[2] ?? '';
    const requestedPage = parsePositiveInt(parts[3], 1);
    const res = await this.ctx.articles.resolveArticleForReader(rawToken, user.id, {
      countView: false,
    });
    if (res.status !== 'ok') {
      const errText =
        res.status === 'expired'
          ? tr('article_expired')
          : res.status === 'unavailable'
            ? tr('article_unavailable')
            : res.status === 'private_denied'
              ? tr('article_private_denied')
              : tr('article_invalid');
      await this.answerCallback(query.id, errText, true);
      return;
    }

    const privateNote = res.isPrivateChannel ? tr('article_private_note') : null;
    const paginated = paginateArticleHtml(
      res.article.title,
      res.article.fullBodyHtml,
      res.article.sourceUrl,
      locale,
      { privateChannelNote: privateNote },
    );
    const safePage = Math.max(1, Math.min(paginated.totalPages, requestedPage));
    const view = renderArticlePage({
      token: res.article.token,
      pageText: paginated.pages[safePage - 1]!,
      page: safePage,
      totalPages: paginated.totalPages,
      returnUrl: res.returnUrl,
      tr,
    });

    await this.answerCallback(query.id);
    const replyMarkup =
      view.keyboard && view.keyboard.length > 0 ? { inline_keyboard: view.keyboard } : undefined;
    if (messageId) {
      try {
        await this.ctx.api.call('editMessageText', {
          chat_id: chatId,
          message_id: messageId,
          text: view.text,
          parse_mode: 'HTML',
          link_preview_options: view.disableWebPagePreview ? { is_disabled: true } : undefined,
          reply_markup: replyMarkup,
        });
        return;
      } catch (err) {
        this.ctx.logger.debug('article.edit_page_fallback', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    await this.ctx.api.call('sendMessage', {
      chat_id: chatId,
      text: view.text,
      parse_mode: 'HTML',
      link_preview_options: view.disableWebPagePreview ? { is_disabled: true } : undefined,
      reply_markup: replyMarkup,
    });
  }

  private async notifyTicketOwner(
    owner: User | null,
    ticketId: number,
    subject: string,
    body: string,
  ): Promise<void> {
    if (!owner || owner.isBanned) return;
    try {
      const ownerLocale = resolveLocale(owner.locale, owner.languageCode);
      const ownerTr = await this.translator(ownerLocale);
      await this.ctx.api.call('sendMessage', {
        chat_id: owner.id,
        text: ownerTr('support_user_notify', { id: ticketId, subject, body }),
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [
              inlineButton(
                ownerTr('support_btn_view_ticket', { id: ticketId }),
                `sup:v:${ticketId}`,
              ),
            ],
          ],
        },
      });
    } catch (err) {
      this.ctx.logger.warn('support.notify_owner_failed', {
        ownerId: owner.id,
        ticketId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async buildAdminDashboard(tr: Translator): Promise<ScreenView> {
    const [users, jobs, tickets, mandatoryActive, customTexts, globalAutomation] =
      await Promise.all([
        this.ctx.users.count(),
        this.ctx.jobs.stats(),
        this.ctx.support.stats(),
        this.ctx.mandatoryChannels.countActive(),
        this.ctx.uiTexts.countOverrides(),
        this.ctx.platformSettings.isGlobalAutomationEnabled(),
      ]);
    return renderAdminDashboard(
      { users, jobs, tickets, mandatoryActive, customTexts, globalAutomation },
      tr,
    );
  }

  private async translator(locale: Locale): Promise<Translator> {
    const overrides = await this.ctx.uiTexts.getOverridesMap(locale);
    return createTranslator(locale, overrides);
  }

  private async syncUser(from: TgUser): Promise<User> {
    return this.ctx.users.upsertFromTelegram({
      id: from.id,
      username: from.username ?? null,
      firstName: from.first_name,
      lastName: from.last_name ?? null,
      languageCode: from.language_code ?? null,
      isBootstrapSuperAdmin: this.ctx.superAdminIds.has(from.id),
    });
  }

  private async answerCallback(id: string, text?: string, showAlert = false): Promise<void> {
    try {
      await this.ctx.api.call('answerCallbackQuery', {
        callback_query_id: id,
        text,
        show_alert: showAlert || undefined,
      });
    } catch (err) {
      this.ctx.logger.debug('callback.answer_failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

function isPlanLimitError(err: DomainError): boolean {
  return err.code === 'LIMIT_EXCEEDED' || Boolean(err.details?.limitKind);
}

function formatPlanLimitReason(err: DomainError, tr: Translator): string {
  const kind = typeof err.details?.limitKind === 'string' ? err.details.limitKind : null;
  const limit = Number(err.details?.limit ?? 0);
  const used = Number(err.details?.used ?? 0);
  switch (kind) {
    case 'channels':
      return tr('plan_limit_channels', { limit });
    case 'sources':
      return tr('plan_limit_sources', { limit });
    case 'ai_requests':
      return tr('plan_limit_ai', { used, limit });
    case 'posts':
      return tr('plan_limit_posts', { used, limit });
    case 'private_ai':
      return tr('plan_limit_private_ai');
    case 'discussion_qa':
      return tr('plan_limit_qa');
    case 'no_active_plan':
      return tr('plan_limit_no_active');
    default:
      return err.message;
  }
}

function parseCommand(text: string): string | null {
  if (!text.startsWith('/')) return null;
  const first = text.slice(1).split(/\s+/)[0] ?? '';
  const cmd = first.split('@')[0]?.toLowerCase() ?? '';
  return cmd || null;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : fallback;
}

function decodeRoleCode(code: string | undefined): UserRole {
  switch (code) {
    case 'c':
      return 'channel_admin';
    case 's':
      return 'super_admin';
    default:
      return 'user';
  }
}

function parseLocaleScope(raw: string | undefined): LocaleScope {
  if (raw === 'en' || raw === 'fa') return raw;
  return 'all';
}
