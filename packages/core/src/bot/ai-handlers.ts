import type { Message } from '@grammyjs/types';
import {
  type AiAdapterKind,
  type AiModelRole,
  deriveProviderNameFromUrl,
  detectAdapterFromBaseUrl,
  getPresetByCode,
} from '../ai/types.js';
import type { Translator } from '../i18n/index.js';
import { parseHttpUrl } from '../ingestion/url-guard.js';
import type { Clock, KvStore, Logger } from '../ports.js';
import type { AiService } from '../services/ai.js';
import type { ChannelService } from '../services/channels.js';
import { DomainError } from '../services/errors.js';
import type { User } from '../storage/repositories.js';
import type { BotApi } from '../telegram/api.js';
import type { DialogState, DialogStore } from './dialog.js';
import { inlineButton, type ScreenView } from './panel.js';
import {
  formatAiTestFailureToast,
  formatConnectionTestBanner,
  renderAiHealthReport,
  renderChannelProvidersList,
  renderEnabledModelsList,
  renderManualProtocolPicker,
  renderModelDetail,
  renderModelExplorer,
  renderProviderAdvancedMenu,
  renderProviderDeleteConfirm,
  renderProviderDetail,
  renderProviderEditMenu,
  renderPublicProvidersList,
} from './screens/ai-screens.js';
import { renderPrompt } from './screens/user-screens.js';

const PRIORITY_CYCLE = [10, 50, 100, 200] as const;
const ROLE_CYCLE: readonly AiModelRole[] = ['default', 'fast', 'quality', 'qa'];
const ADAPTER_CYCLE: readonly AiAdapterKind[] = ['openai_compat', 'anthropic', 'gemini'];
const BROWSE_STATE_TTL = 900; // 15 minutes

interface BrowseFilterState {
  query: string | null;
  family: string | null;
  page: number;
}

export interface AiHandlerDeps {
  api: BotApi;
  kv: KvStore;
  clock: Clock;
  logger: Logger;
  dialogs: DialogStore;
  channels: ChannelService;
  ai: AiService;
}

export class AiBotHandlers {
  constructor(private readonly deps: AiHandlerDeps) {}

  private browseKey(userId: number, providerId: number): string {
    return `aib:${userId}:${providerId}`;
  }

  private async getBrowseState(userId: number, providerId: number): Promise<BrowseFilterState> {
    const saved = await this.deps.kv.get<BrowseFilterState>(this.browseKey(userId, providerId));
    return saved ?? { query: null, family: null, page: 1 };
  }

  private async setBrowseState(
    userId: number,
    providerId: number,
    state: BrowseFilterState,
  ): Promise<void> {
    await this.deps.kv.set(this.browseKey(userId, providerId), state, BROWSE_STATE_TTL);
  }

  private sendTyping(chatId: number): void {
    void this.deps.api
      .call('sendChatAction', { chat_id: chatId, action: 'typing' })
      .catch(() => undefined);
  }

  async handleCallback(
    user: User,
    parts: string[],
    tr: Translator,
  ): Promise<{ view: ScreenView; toast?: string; alert?: boolean }> {
    const action = parts[1];
    const nowSec = this.deps.clock.now();

    switch (action) {
      case 'pl': {
        const page = parsePosInt(parts[2], 1);
        const list = await this.deps.ai.listPublicProviders(user.id, page);
        const defMap = await this.deps.ai.getDefaultModelsMap(list.items);
        return { view: renderPublicProvidersList(list, nowSec, tr, defMap) };
      }

      case 'cl': {
        const channelId = parsePosInt(parts[2], 0);
        const page = parsePosInt(parts[3], 1);
        const res = await this.deps.ai.listChannelProviders(user.id, channelId, page);
        const defMap = await this.deps.ai.getDefaultModelsMap(res.page.items);
        return {
          view: renderChannelProvidersList(
            res.channel,
            res.allowPrivateAi,
            res.page,
            nowSec,
            tr,
            defMap,
          ),
        };
      }

      case 'pref': {
        const channelId = parsePosInt(parts[2], 0);
        const res = await this.deps.ai.listChannelProviders(user.id, channelId, 1);
        const defMap = await this.deps.ai.getDefaultModelsMap(res.page.items);
        return {
          view: renderChannelProvidersList(res.channel, true, res.page, nowSec, tr, defMap),
          toast: tr('toast_ai_priority_auto'),
        };
      }

      case 'st':
      case 'hlth': {
        const report = await this.deps.ai.getHealthReport(user.id);
        return { view: renderAiHealthReport(report, tr) };
      }

      // Direct, zero-preset registration flow: Base URL -> API Key -> auto-test -> model selection!
      case 'a': {
        const scopeCode = parts[2];
        if (scopeCode === 'p') {
          if (user.role !== 'super_admin') throw new DomainError('FORBIDDEN', tr('admin_denied'));
          await this.deps.dialogs.set(user.id, {
            kind: 'ai_direct_baseurl',
            scope: 'public',
            channelId: null,
          });
          return {
            view: renderPrompt(tr('ai_direct_baseurl_prompt'), tr, 'ai:pl:1', [
              inlineButton(tr('btn_ai_other_protocol'), 'ai:advadd:p'),
            ]),
          };
        }
        const channelId = parsePosInt(parts[3], 0);
        await this.deps.ai.listChannelProviders(user.id, channelId, 1);
        await this.deps.dialogs.set(user.id, {
          kind: 'ai_direct_baseurl',
          scope: 'channel',
          channelId,
        });
        return {
          view: renderPrompt(tr('ai_direct_baseurl_prompt'), tr, `ai:cl:${channelId}:1`, [
            inlineButton(tr('btn_ai_other_protocol'), `ai:advadd:c:${channelId}`),
          ]),
        };
      }

      // Optional manual protocol picker when user explicitly requests non-auto-detected adapter
      case 'advadd': {
        const scopeCode = parts[2];
        const isPublic = scopeCode === 'p';
        if (isPublic && user.role !== 'super_admin') {
          throw new DomainError('FORBIDDEN', tr('admin_denied'));
        }
        const channelId = isPublic ? null : parsePosInt(parts[3], 0);
        return { view: renderManualProtocolPicker(isPublic ? 'public' : 'channel', channelId, tr) };
      }

      // Backwards-compatible preset / explicit protocol selection
      case 'ap': {
        const scopeCode = parts[2];
        const isPublic = scopeCode === 'p';
        const channelId = isPublic ? null : parsePosInt(parts[3], 0);
        const presetCode = isPublic ? parts[3] : parts[4];
        const preset = getPresetByCode(presetCode);
        if (!preset) throw new DomainError('VALIDATION', 'Unknown AI provider preset.');

        if (isPublic && user.role !== 'super_admin') {
          throw new DomainError('FORBIDDEN', tr('admin_denied'));
        }
        const backCb = isPublic ? 'ai:pl:1' : `ai:cl:${channelId}:1`;

        if (preset.askBaseUrl) {
          await this.deps.dialogs.set(user.id, {
            kind: 'ai_add_baseurl',
            scope: isPublic ? 'public' : 'channel',
            channelId,
            adapter: preset.adapter,
          });
          return {
            view: renderPrompt(tr('ai_baseurl_prompt', { adapter: preset.adapter }), tr, backCb),
          };
        }

        await this.deps.dialogs.set(user.id, {
          kind: 'ai_add_apikey',
          scope: isPublic ? 'public' : 'channel',
          channelId,
          adapter: preset.adapter,
          name: preset.label,
          baseUrl: preset.defaultBaseUrl,
        });
        return {
          view: renderPrompt(
            tr('ai_direct_apikey_prompt', { name: preset.label, baseUrl: preset.defaultBaseUrl }),
            tr,
            backCb,
          ),
        };
      }

      case 'v': {
        const pid = parsePosInt(parts[2], 0);
        const { provider, modelCount, defaultModel } = await this.deps.ai.getProviderForActor(
          user.id,
          pid,
        );
        return {
          view: renderProviderDetail(provider, modelCount, nowSec, tr, undefined, defaultModel),
        };
      }

      // Direct Provider Connectivity & Default Model Test
      case 'test': {
        const pid = parsePosInt(parts[2], 0);
        this.sendTyping(user.id);
        const testRes = await this.deps.ai.testProviderConnection(user.id, pid);
        const { modelCount } = await this.deps.ai.getProviderForActor(user.id, pid);
        const banner = formatConnectionTestBanner(testRes, tr);
        return {
          view: renderProviderDetail(
            testRes.provider,
            modelCount,
            this.deps.clock.now(),
            tr,
            banner,
            testRes.defaultModel,
          ),
          toast: testRes.ok
            ? tr('toast_ai_conn_ok', { ms: testRes.latencyMs })
            : formatAiTestFailureToast(testRes, tr),
          alert: !testRes.ok,
        };
      }

      case 'ed': {
        const pid = parsePosInt(parts[2], 0);
        const { provider } = await this.deps.ai.getProviderForActor(user.id, pid);
        return { view: renderProviderEditMenu(provider, tr) };
      }

      case 'adv': {
        const pid = parsePosInt(parts[2], 0);
        const { provider, modelCount } = await this.deps.ai.getProviderForActor(user.id, pid);
        return { view: renderProviderAdvancedMenu(provider, modelCount, tr) };
      }

      case 'adp': {
        const pid = parsePosInt(parts[2], 0);
        const { provider, modelCount } = await this.deps.ai.getProviderForActor(user.id, pid);
        const idx = ADAPTER_CYCLE.indexOf(provider.adapter);
        const nextAdapter = ADAPTER_CYCLE[(idx + 1) % ADAPTER_CYCLE.length]!;
        const updated = await this.deps.ai.updateProvider(user.id, pid, { adapter: nextAdapter });
        return {
          view: renderProviderAdvancedMenu(updated, modelCount, tr),
          toast: tr('ai_protocol_switched', { adapter: nextAdapter }),
        };
      }

      case 'rn': {
        const pid = parsePosInt(parts[2], 0);
        const { provider } = await this.deps.ai.getProviderForActor(user.id, pid);
        await this.deps.dialogs.set(user.id, { kind: 'ai_edit_name', providerId: pid });
        return {
          view: renderPrompt(tr('ai_rename_prompt', { name: provider.name }), tr, `ai:ed:${pid}`),
        };
      }

      case 'g': {
        const pid = parsePosInt(parts[2], 0);
        const { provider, modelCount, defaultModel } = await this.deps.ai.getProviderForActor(
          user.id,
          pid,
        );
        const updated = await this.deps.ai.updateProvider(user.id, pid, {
          isActive: !provider.isActive,
        });
        return {
          view: renderProviderDetail(updated, modelCount, nowSec, tr, undefined, defaultModel),
          toast: updated.isActive ? tr('toast_enabled') : tr('toast_paused'),
        };
      }

      case 'pr': {
        const pid = parsePosInt(parts[2], 0);
        const { provider, modelCount } = await this.deps.ai.getProviderForActor(user.id, pid);
        const idx = PRIORITY_CYCLE.indexOf(provider.priority as (typeof PRIORITY_CYCLE)[number]);
        const nextP = PRIORITY_CYCLE[(idx + 1) % PRIORITY_CYCLE.length]!;
        const updated = await this.deps.ai.updateProvider(user.id, pid, { priority: nextP });
        return {
          view: renderProviderAdvancedMenu(updated, modelCount, tr),
          toast: tr('toast_priority_changed', { priority: nextP }),
        };
      }

      case 'rc': {
        const pid = parsePosInt(parts[2], 0);
        const updated = await this.deps.ai.resetProviderCircuit(user.id, pid);
        const { modelCount } = await this.deps.ai.getProviderForActor(user.id, pid);
        return {
          view: renderProviderAdvancedMenu(updated, modelCount, tr),
          toast: tr('ai_circuit_reset_ok'),
        };
      }

      case 'bu': {
        const pid = parsePosInt(parts[2], 0);
        const { provider } = await this.deps.ai.getProviderForActor(user.id, pid);
        await this.deps.dialogs.set(user.id, { kind: 'ai_edit_baseurl', providerId: pid });
        return {
          view: renderPrompt(
            tr('ai_edit_baseurl_prompt', { name: provider.name, baseUrl: provider.baseUrl }),
            tr,
            `ai:ed:${pid}`,
          ),
        };
      }

      case 'ak': {
        const pid = parsePosInt(parts[2], 0);
        const { provider } = await this.deps.ai.getProviderForActor(user.id, pid);
        await this.deps.dialogs.set(user.id, { kind: 'ai_edit_key', providerId: pid });
        return {
          view: renderPrompt(tr('ai_edit_key_prompt', { name: provider.name }), tr, `ai:ed:${pid}`),
        };
      }

      case 'd': {
        const pid = parsePosInt(parts[2], 0);
        const { provider } = await this.deps.ai.getProviderForActor(user.id, pid);
        return { view: renderProviderDeleteConfirm(provider, tr) };
      }

      case 'dc': {
        const pid = parsePosInt(parts[2], 0);
        const deleted = await this.deps.ai.deleteProvider(user.id, pid);
        if (deleted.scope === 'public') {
          const list = await this.deps.ai.listPublicProviders(user.id, 1);
          const defMap = await this.deps.ai.getDefaultModelsMap(list.items);
          return {
            view: renderPublicProvidersList(list, nowSec, tr, defMap),
            toast: tr('ai_deleted_ok'),
          };
        }
        const res = await this.deps.ai.listChannelProviders(user.id, deleted.channelId!, 1);
        const defMap = await this.deps.ai.getDefaultModelsMap(res.page.items);
        return {
          view: renderChannelProvidersList(
            res.channel,
            res.allowPrivateAi,
            res.page,
            nowSec,
            tr,
            defMap,
          ),
          toast: tr('ai_deleted_ok'),
        };
      }

      // --- Paginated & Searchable Remote Model Explorer ---
      case 'br': {
        const pid = parsePosInt(parts[2], 0);
        const page = parsePosInt(parts[3], 1);
        const st = await this.getBrowseState(user.id, pid);
        st.page = page;
        await this.setBrowseState(user.id, pid, st);
        try {
          const res = await this.deps.ai.browseProviderModels(user.id, pid, {
            query: st.query,
            family: st.family,
            page,
          });
          return { view: renderModelExplorer(res, tr) };
        } catch (err) {
          // Graceful fallback when endpoint does not expose /models: prompt manual model ID directly
          const { provider, modelCount, defaultModel } = await this.deps.ai.getProviderForActor(
            user.id,
            pid,
          );
          const msg = err instanceof Error ? err.message : String(err);
          return {
            view: renderProviderDetail(
              provider,
              modelCount,
              nowSec,
              tr,
              tr('ai_provider_created_manual_hint', {
                name: provider.name,
                error: msg.slice(0, 140),
              }),
              defaultModel,
            ),
          };
        }
      }

      case 'bf': {
        const pid = parsePosInt(parts[2], 0);
        const famCode = parts[3];
        const st = await this.getBrowseState(user.id, pid);
        if (famCode === 'all') {
          st.family = null;
        } else {
          const idx = parsePosInt(famCode, -1);
          const cur = await this.deps.ai.browseProviderModels(user.id, pid, { page: 1 });
          st.family = cur.families[idx]?.key ?? null;
        }
        st.page = 1;
        await this.setBrowseState(user.id, pid, st);
        const res = await this.deps.ai.browseProviderModels(user.id, pid, {
          query: st.query,
          family: st.family,
          page: 1,
        });
        return { view: renderModelExplorer(res, tr) };
      }

      case 'bs': {
        const pid = parsePosInt(parts[2], 0);
        const { provider } = await this.deps.ai.getProviderForActor(user.id, pid);
        await this.deps.dialogs.set(user.id, { kind: 'ai_model_search', providerId: pid });
        return {
          view: renderPrompt(tr('ai_search_prompt', { name: provider.name }), tr, `ai:br:${pid}:1`),
        };
      }

      case 'bc': {
        const pid = parsePosInt(parts[2], 0);
        const st: BrowseFilterState = { query: null, family: null, page: 1 };
        await this.setBrowseState(user.id, pid, st);
        const res = await this.deps.ai.browseProviderModels(user.id, pid, { page: 1 });
        return { view: renderModelExplorer(res, tr), toast: tr('toast_filter_cleared') };
      }

      case 'bx': {
        const pid = parsePosInt(parts[2], 0);
        const st = await this.getBrowseState(user.id, pid);
        st.page = 1;
        await this.setBrowseState(user.id, pid, st);
        const res = await this.deps.ai.browseProviderModels(user.id, pid, {
          query: st.query,
          family: st.family,
          page: 1,
          refresh: true,
        });
        return { view: renderModelExplorer(res, tr), toast: tr('toast_refreshed') };
      }

      case 'bt': {
        const pid = parsePosInt(parts[2], 0);
        const catalogIdx = parsePosInt(parts[3], -1);
        const toggled = await this.deps.ai.toggleCatalogModel(user.id, pid, catalogIdx);
        const st = await this.getBrowseState(user.id, pid);
        const res = await this.deps.ai.browseProviderModels(user.id, pid, {
          query: st.query,
          family: st.family,
          page: st.page,
        });
        const toast =
          toggled.action === 'added' ? `✅ ${toggled.modelId}` : `➖ ${toggled.modelId}`;
        return { view: renderModelExplorer(res, tr), toast };
      }

      case 'ma': {
        const pid = parsePosInt(parts[2], 0);
        const { provider } = await this.deps.ai.getProviderForActor(user.id, pid);
        await this.deps.dialogs.set(user.id, { kind: 'ai_model_manual', providerId: pid });
        return {
          view: renderPrompt(
            tr('ai_manual_model_prompt', { name: provider.name }),
            tr,
            `ai:v:${pid}`,
          ),
        };
      }

      // --- Enabled Models, Default Selection & Live Ping Test ---
      case 'ml': {
        const pid = parsePosInt(parts[2], 0);
        const page = parsePosInt(parts[3], 1);
        const { provider, page: list } = await this.deps.ai.listProviderModels(user.id, pid, page);
        return { view: renderEnabledModelsList(provider, list, tr) };
      }

      case 'mv': {
        const mid = parsePosInt(parts[2], 0);
        const { model, provider } = await this.deps.ai.getModelForActor(user.id, mid);
        return { view: renderModelDetail(model, provider, tr) };
      }

      case 'mdset': {
        const mid = parsePosInt(parts[2], 0);
        const { model, provider } = await this.deps.ai.setDefaultModel(user.id, mid);
        return {
          view: renderModelDetail(model, provider, tr),
          toast: tr('ai_default_model_set', { model: model.modelId }),
        };
      }

      case 'mt': {
        const mid = parsePosInt(parts[2], 0);
        this.sendTyping(user.id);
        const result = await this.deps.ai.testModel(user.id, mid);
        return {
          view: renderModelDetail(result.model, result.provider, tr, result),
          toast: result.ok
            ? tr('toast_ai_conn_ok', { ms: result.latencyMs })
            : formatAiTestFailureToast(
                {
                  httpStatus: result.httpStatus,
                  error: result.error,
                  defaultModel: result.model,
                },
                tr,
              ),
          alert: !result.ok,
        };
      }

      case 'mr': {
        const mid = parsePosInt(parts[2], 0);
        const { model, provider } = await this.deps.ai.getModelForActor(user.id, mid);
        const idx = ROLE_CYCLE.indexOf(model.role);
        const nextRole = ROLE_CYCLE[(idx + 1) % ROLE_CYCLE.length]!;
        const updated = await this.deps.ai.updateModel(user.id, mid, { role: nextRole });
        return {
          view: renderModelDetail(updated, provider, tr),
          toast: tr('toast_role_changed', { role: nextRole }),
        };
      }

      case 'mp': {
        const mid = parsePosInt(parts[2], 0);
        const { model, provider } = await this.deps.ai.getModelForActor(user.id, mid);
        const idx = PRIORITY_CYCLE.indexOf(model.priority as (typeof PRIORITY_CYCLE)[number]);
        const nextP = PRIORITY_CYCLE[(idx + 1) % PRIORITY_CYCLE.length]!;
        const updated = await this.deps.ai.updateModel(user.id, mid, { priority: nextP });
        return {
          view: renderModelDetail(updated, provider, tr),
          toast: tr('toast_priority_changed', { priority: nextP }),
        };
      }

      case 'md': {
        const mid = parsePosInt(parts[2], 0);
        const provider = await this.deps.ai.deleteModel(user.id, mid);
        const { page: list } = await this.deps.ai.listProviderModels(user.id, provider.id, 1);
        return { view: renderEnabledModelsList(provider, list, tr), toast: tr('toast_deleted') };
      }

      default:
        throw new DomainError('NOT_FOUND', 'Unknown AI action.');
    }
  }

  async handleDialogInput(
    user: User,
    chatId: number,
    message: Message,
    dialog: DialogState,
    tr: Translator,
  ): Promise<ScreenView | null> {
    const text = (message.text ?? '').trim();
    const nowSec = this.deps.clock.now();

    switch (dialog.kind) {
      case 'ai_direct_baseurl':
      case 'ai_add_baseurl': {
        let name: string | undefined;
        let rawUrl = text;
        const pipe = text.indexOf('|');
        if (pipe > 0) {
          name = text.slice(0, pipe).trim() || undefined;
          rawUrl = text.slice(pipe + 1).trim();
        }
        const parsed = parseHttpUrl(rawUrl);
        const adapter =
          dialog.kind === 'ai_add_baseurl'
            ? dialog.adapter
            : (dialog.adapter ?? detectAdapterFromBaseUrl(parsed.href));
        const finalName = name ?? deriveProviderNameFromUrl(parsed.href);
        await this.deps.dialogs.set(user.id, {
          kind: 'ai_add_apikey',
          scope: dialog.scope,
          channelId: dialog.channelId,
          adapter,
          name: finalName,
          baseUrl: parsed.href,
        });
        const backCb = dialog.scope === 'public' ? 'ai:pl:1' : `ai:cl:${dialog.channelId}:1`;
        return renderPrompt(
          tr('ai_direct_apikey_prompt', { name: finalName, baseUrl: parsed.href }),
          tr,
          backCb,
        );
      }

      case 'ai_add_apikey': {
        // Delete user's raw API key message from chat immediately for OPSEC
        if (typeof message.message_id === 'number') {
          await this.deps.api
            .call('deleteMessage', { chat_id: chatId, message_id: message.message_id })
            .catch(() => undefined);
        }

        let rawKey = text;
        let baseUrl = dialog.baseUrl;
        const pipe = text.indexOf('|');
        if (pipe > 0) {
          rawKey = text.slice(0, pipe).trim();
          const overrideUrl = text.slice(pipe + 1).trim();
          if (overrideUrl) baseUrl = overrideUrl;
        }
        const apiKey = rawKey.toLowerCase() === 'none' ? null : rawKey;

        // Model is completely OPTIONAL when adding a provider!
        const created = await this.deps.ai.createProvider(user.id, {
          scope: dialog.scope,
          channelId: dialog.channelId,
          name: dialog.name,
          adapter: dialog.adapter,
          baseUrl,
          apiKey,
        });
        await this.deps.dialogs.clear(user.id);
        this.sendTyping(chatId);

        // Immediately test connectivity & fetch available models so user gets clear feedback right away!
        const connTest = await this.deps.ai.testProviderConnection(user.id, created.id);
        if (connTest.ok && connTest.modelsDiscovered > 0) {
          await this.setBrowseState(user.id, created.id, { query: null, family: null, page: 1 });
          const browse = await this.deps.ai.browseProviderModels(user.id, created.id, {
            page: 1,
            refresh: false,
          });
          return renderModelExplorer(
            browse,
            tr,
            tr('ai_conn_ok_pick_model', {
              latencyMs: connTest.latencyMs,
              count: browse.totalCatalog,
            }),
          );
        }

        const banner = connTest.ok
          ? tr('ai_provider_created_ok', { name: created.name })
          : `${formatConnectionTestBanner(connTest, tr)}\n\n${tr(
              'ai_provider_created_manual_hint',
              {
                name: created.name,
                error: connTest.error ?? 'Model list unavailable',
              },
            )}`;
        return renderProviderDetail(connTest.provider, 0, this.deps.clock.now(), tr, banner, null);
      }

      case 'ai_edit_name': {
        const updated = await this.deps.ai.updateProvider(user.id, dialog.providerId, {
          name: text,
        });
        const { modelCount, defaultModel } = await this.deps.ai.getProviderForActor(
          user.id,
          updated.id,
        );
        await this.deps.dialogs.clear(user.id);
        return renderProviderDetail(
          updated,
          modelCount,
          nowSec,
          tr,
          tr('ai_renamed_ok'),
          defaultModel,
        );
      }

      case 'ai_edit_baseurl': {
        const updated = await this.deps.ai.updateProvider(user.id, dialog.providerId, {
          baseUrl: text,
        });
        const { modelCount, defaultModel } = await this.deps.ai.getProviderForActor(
          user.id,
          updated.id,
        );
        await this.deps.dialogs.clear(user.id);
        return renderProviderDetail(
          updated,
          modelCount,
          nowSec,
          tr,
          tr('ai_baseurl_saved'),
          defaultModel,
        );
      }

      case 'ai_edit_key': {
        if (typeof message.message_id === 'number') {
          await this.deps.api
            .call('deleteMessage', { chat_id: chatId, message_id: message.message_id })
            .catch(() => undefined);
        }
        const apiKey = text.toLowerCase() === 'none' ? null : text;
        const updated = await this.deps.ai.updateProvider(user.id, dialog.providerId, { apiKey });
        const { modelCount, defaultModel } = await this.deps.ai.getProviderForActor(
          user.id,
          updated.id,
        );
        await this.deps.dialogs.clear(user.id);
        return renderProviderDetail(
          updated,
          modelCount,
          nowSec,
          tr,
          tr('ai_key_saved'),
          defaultModel,
        );
      }

      case 'ai_model_search': {
        const st = await this.getBrowseState(user.id, dialog.providerId);
        st.query = text.toLowerCase() === 'clear' ? null : text.slice(0, 80);
        st.page = 1;
        await this.setBrowseState(user.id, dialog.providerId, st);
        await this.deps.dialogs.clear(user.id);
        const res = await this.deps.ai.browseProviderModels(user.id, dialog.providerId, {
          query: st.query,
          family: st.family,
          page: 1,
        });
        return renderModelExplorer(res, tr);
      }

      case 'ai_model_manual': {
        const saved = await this.deps.ai.addModel(user.id, dialog.providerId, { modelId: text });
        const { provider } = await this.deps.ai.getProviderForActor(user.id, dialog.providerId);
        await this.deps.dialogs.clear(user.id);
        return renderModelDetail(saved, provider, tr);
      }

      default:
        return null;
    }
  }
}

function parsePosInt(raw: string | undefined, fallback: number): number {
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : fallback;
}
