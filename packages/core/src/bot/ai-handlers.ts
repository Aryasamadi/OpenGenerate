import type { Message } from '@grammyjs/types';
import { type AiModelRole, getPresetByCode } from '../ai/types.js';
import type { Translator } from '../i18n/index.js';
import { parseHttpUrl } from '../ingestion/url-guard.js';
import type { Clock, KvStore, Logger } from '../ports.js';
import type { AiService } from '../services/ai.js';
import type { ChannelService } from '../services/channels.js';
import { DomainError } from '../services/errors.js';
import type { User } from '../storage/repositories.js';
import type { BotApi } from '../telegram/api.js';
import type { DialogState, DialogStore } from './dialog.js';
import type { ScreenView } from './panel.js';
import {
  renderAiHealthReport,
  renderChannelProvidersList,
  renderEnabledModelsList,
  renderModelDetail,
  renderModelExplorer,
  renderProviderDeleteConfirm,
  renderProviderDetail,
  renderProviderPresetPicker,
  renderPublicProvidersList,
} from './screens/ai-screens.js';
import { renderPrompt } from './screens/user-screens.js';

const PRIORITY_CYCLE = [10, 50, 100, 200] as const;
const ROLE_CYCLE: readonly AiModelRole[] = ['default', 'fast', 'quality', 'qa'];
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
        return { view: renderPublicProvidersList(list, nowSec, tr) };
      }

      case 'cl': {
        const channelId = parsePosInt(parts[2], 0);
        const page = parsePosInt(parts[3], 1);
        const res = await this.deps.ai.listChannelProviders(user.id, channelId, page);
        return {
          view: renderChannelProvidersList(res.channel, res.allowPrivateAi, res.page, nowSec, tr),
        };
      }

      case 'pref': {
        const channelId = parsePosInt(parts[2], 0);
        const ch = await this.deps.channels.getChannelForActor(user.id, channelId);
        await this.deps.channels.updateContentConfig(user.id, channelId, {
          preferPrivateAi: !ch.contentConfig.preferPrivateAi,
        });
        const res = await this.deps.ai.listChannelProviders(user.id, channelId, 1);
        return {
          view: renderChannelProvidersList(res.channel, res.allowPrivateAi, res.page, nowSec, tr),
        };
      }

      case 'st': {
        const report = await this.deps.ai.getHealthReport(user.id);
        return { view: renderAiHealthReport(report, tr) };
      }

      case 'a': {
        const scopeCode = parts[2];
        if (scopeCode === 'p') {
          if (user.role !== 'super_admin') throw new DomainError('FORBIDDEN', tr('admin_denied'));
          return { view: renderProviderPresetPicker('public', null, tr) };
        }
        const channelId = parsePosInt(parts[3], 0);
        const res = await this.deps.ai.listChannelProviders(user.id, channelId, 1);
        if (!res.allowPrivateAi && user.role !== 'super_admin') {
          throw new DomainError('FORBIDDEN', 'Private AI requires a plan with Private AI enabled.');
        }
        return { view: renderProviderPresetPicker('channel', channelId, tr) };
      }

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
        const backCb = isPublic ? 'ai:a:p' : `ai:a:c:${channelId}`;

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
            tr('ai_apikey_prompt', { name: preset.label, baseUrl: preset.defaultBaseUrl }),
            tr,
            backCb,
          ),
        };
      }

      case 'v': {
        const pid = parsePosInt(parts[2], 0);
        const { provider, modelCount } = await this.deps.ai.getProviderForActor(user.id, pid);
        return { view: renderProviderDetail(provider, modelCount, nowSec, tr) };
      }

      case 'g': {
        const pid = parsePosInt(parts[2], 0);
        const { provider, modelCount } = await this.deps.ai.getProviderForActor(user.id, pid);
        const updated = await this.deps.ai.updateProvider(user.id, pid, {
          isActive: !provider.isActive,
        });
        return { view: renderProviderDetail(updated, modelCount, nowSec, tr) };
      }

      case 'pr': {
        const pid = parsePosInt(parts[2], 0);
        const { provider, modelCount } = await this.deps.ai.getProviderForActor(user.id, pid);
        const idx = PRIORITY_CYCLE.indexOf(provider.priority as (typeof PRIORITY_CYCLE)[number]);
        const nextP = PRIORITY_CYCLE[(idx + 1) % PRIORITY_CYCLE.length]!;
        const updated = await this.deps.ai.updateProvider(user.id, pid, { priority: nextP });
        return { view: renderProviderDetail(updated, modelCount, nowSec, tr) };
      }

      case 'rc': {
        const pid = parsePosInt(parts[2], 0);
        const updated = await this.deps.ai.resetProviderCircuit(user.id, pid);
        const { modelCount } = await this.deps.ai.getProviderForActor(user.id, pid);
        return {
          view: renderProviderDetail(updated, modelCount, nowSec, tr),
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
            `ai:v:${pid}`,
          ),
        };
      }

      case 'ak': {
        const pid = parsePosInt(parts[2], 0);
        const { provider } = await this.deps.ai.getProviderForActor(user.id, pid);
        await this.deps.dialogs.set(user.id, { kind: 'ai_edit_key', providerId: pid });
        return {
          view: renderPrompt(tr('ai_edit_key_prompt', { name: provider.name }), tr, `ai:v:${pid}`),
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
          return {
            view: renderPublicProvidersList(list, nowSec, tr),
            toast: tr('ai_deleted_ok'),
          };
        }
        const res = await this.deps.ai.listChannelProviders(user.id, deleted.channelId!, 1);
        return {
          view: renderChannelProvidersList(res.channel, res.allowPrivateAi, res.page, nowSec, tr),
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
        const res = await this.deps.ai.browseProviderModels(user.id, pid, {
          query: st.query,
          family: st.family,
          page,
        });
        return { view: renderModelExplorer(res, tr) };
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
        return { view: renderModelExplorer(res, tr) };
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
        return { view: renderModelExplorer(res, tr) };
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

      // --- Enabled Models & Live Ping Test ---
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

      case 'mt': {
        const mid = parsePosInt(parts[2], 0);
        const result = await this.deps.ai.testModel(user.id, mid);
        return {
          view: renderModelDetail(result.model, result.provider, tr, result),
          toast: result.ok ? `✅ ${result.latencyMs}ms` : '❌ Ping failed',
          alert: !result.ok,
        };
      }

      case 'mr': {
        const mid = parsePosInt(parts[2], 0);
        const { model, provider } = await this.deps.ai.getModelForActor(user.id, mid);
        const idx = ROLE_CYCLE.indexOf(model.role);
        const nextRole = ROLE_CYCLE[(idx + 1) % ROLE_CYCLE.length]!;
        const updated = await this.deps.ai.updateModel(user.id, mid, { role: nextRole });
        return { view: renderModelDetail(updated, provider, tr) };
      }

      case 'mp': {
        const mid = parsePosInt(parts[2], 0);
        const { model, provider } = await this.deps.ai.getModelForActor(user.id, mid);
        const idx = PRIORITY_CYCLE.indexOf(model.priority as (typeof PRIORITY_CYCLE)[number]);
        const nextP = PRIORITY_CYCLE[(idx + 1) % PRIORITY_CYCLE.length]!;
        const updated = await this.deps.ai.updateModel(user.id, mid, { priority: nextP });
        return { view: renderModelDetail(updated, provider, tr) };
      }

      case 'md': {
        const mid = parsePosInt(parts[2], 0);
        const provider = await this.deps.ai.deleteModel(user.id, mid);
        const { page: list } = await this.deps.ai.listProviderModels(user.id, provider.id, 1);
        return { view: renderEnabledModelsList(provider, list, tr) };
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
      case 'ai_add_baseurl': {
        let name: string | undefined;
        let rawUrl = text;
        const pipe = text.indexOf('|');
        if (pipe > 0) {
          name = text.slice(0, pipe).trim() || undefined;
          rawUrl = text.slice(pipe + 1).trim();
        }
        const parsed = parseHttpUrl(rawUrl);
        const finalName = name ?? parsed.host.replace(/^www\./, '');
        await this.deps.dialogs.set(user.id, {
          kind: 'ai_add_apikey',
          scope: dialog.scope,
          channelId: dialog.channelId,
          adapter: dialog.adapter,
          name: finalName,
          baseUrl: parsed.href,
        });
        const backCb = dialog.scope === 'public' ? 'ai:a:p' : `ai:a:c:${dialog.channelId}`;
        return renderPrompt(
          tr('ai_apikey_prompt', { name: finalName, baseUrl: parsed.href }),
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

        // Auto-discover remote models right after saving the token and open Model Explorer!
        try {
          await this.setBrowseState(user.id, created.id, { query: null, family: null, page: 1 });
          const browse = await this.deps.ai.browseProviderModels(user.id, created.id, {
            page: 1,
            refresh: true,
          });
          if (browse.totalCatalog > 0) {
            return renderModelExplorer(
              browse,
              tr,
              tr('ai_provider_created_browse_ok', {
                name: created.name,
                count: browse.totalCatalog,
              }),
            );
          }
          return renderProviderDetail(
            created,
            0,
            nowSec,
            tr,
            tr('ai_provider_created_ok', { name: created.name }),
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return renderProviderDetail(
            created,
            0,
            nowSec,
            tr,
            tr('ai_provider_created_manual_hint', { name: created.name, error: msg.slice(0, 140) }),
          );
        }
      }

      case 'ai_edit_baseurl': {
        const updated = await this.deps.ai.updateProvider(user.id, dialog.providerId, {
          baseUrl: text,
        });
        const { modelCount } = await this.deps.ai.getProviderForActor(user.id, updated.id);
        await this.deps.dialogs.clear(user.id);
        return renderProviderDetail(updated, modelCount, nowSec, tr, tr('ai_baseurl_saved'));
      }

      case 'ai_edit_key': {
        if (typeof message.message_id === 'number') {
          await this.deps.api
            .call('deleteMessage', { chat_id: chatId, message_id: message.message_id })
            .catch(() => undefined);
        }
        const apiKey = text.toLowerCase() === 'none' ? null : text;
        const updated = await this.deps.ai.updateProvider(user.id, dialog.providerId, { apiKey });
        const { modelCount } = await this.deps.ai.getProviderForActor(user.id, updated.id);
        await this.deps.dialogs.clear(user.id);
        return renderProviderDetail(updated, modelCount, nowSec, tr, tr('ai_key_saved'));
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
