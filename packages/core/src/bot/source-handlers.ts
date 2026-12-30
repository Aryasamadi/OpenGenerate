import type { Message } from '@grammyjs/types';
import type { Translator } from '../i18n/index.js';
import type { SourceConfig, SourceCredentials, SourceKind } from '../ingestion/types.js';
import type { Logger } from '../ports.js';
import type { ChannelService } from '../services/channels.js';
import { DomainError } from '../services/errors.js';
import type { SourceService } from '../services/sources.js';
import type { User } from '../storage/repositories.js';
import type { BotApi } from '../telegram/api.js';
import type { DialogState, DialogStore } from './dialog.js';
import type { ScreenView } from './panel.js';
import {
  renderChannelSourcesList,
  renderDiscoveredItems,
  renderSourceDeleteConfirm,
  renderSourceDetail,
  renderSourceKindPicker,
  renderSourceTestResult,
} from './screens/source-screens.js';
import { renderPrompt } from './screens/user-screens.js';

const POLL_INTERVAL_CYCLE = [300, 900, 1800, 3600, 21_600, 86_400] as const;
const VALID_KINDS = new Set<SourceKind>(['rss', 'api', 'sitemap', 'html']);

const STRING_CONFIG_KEYS = new Set<keyof SourceConfig>([
  'linkPattern',
  'itemsPath',
  'idPath',
  'titlePath',
  'urlPath',
  'bodyPath',
  'summaryPath',
  'authorPath',
  'datePath',
  'imagePath',
  'videoPath',
  'tagsPath',
  'itemSelector',
  'titleSelector',
  'linkSelector',
  'contentSelector',
  'imageSelector',
  'dateSelector',
]);

export interface SourceHandlerDeps {
  api: BotApi;
  logger: Logger;
  dialogs: DialogStore;
  channels: ChannelService;
  sources: SourceService;
}

export class SourceBotHandlers {
  constructor(private readonly deps: SourceHandlerDeps) {}

  async handleCallback(
    user: User,
    parts: string[],
    tr: Translator,
  ): Promise<{ view: ScreenView; toast?: string; alert?: boolean }> {
    const action = parts[1];
    switch (action) {
      case 'l': {
        const channelId = parsePosInt(parts[2], 0);
        const page = parsePosInt(parts[3], 1);
        const [ch, list] = await Promise.all([
          this.deps.channels.getChannelForActor(user.id, channelId),
          this.deps.sources.listChannelSources(user.id, channelId, page),
        ]);
        return { view: renderChannelSourcesList(ch, list.page, list.limit, tr) };
      }

      case 'a': {
        const channelId = parsePosInt(parts[2], 0);
        const ch = await this.deps.channels.getChannelForActor(user.id, channelId);
        return { view: renderSourceKindPicker(ch, tr) };
      }

      case 'ak': {
        const channelId = parsePosInt(parts[2], 0);
        const kindRaw = parts[3] as SourceKind;
        if (!VALID_KINDS.has(kindRaw)) {
          throw new DomainError('VALIDATION', 'Invalid source type.');
        }
        await this.deps.channels.getChannelForActor(user.id, channelId);
        await this.deps.dialogs.set(user.id, {
          kind: 'source_add_url',
          channelId,
          sourceKind: kindRaw,
        });
        return {
          view: renderPrompt(
            tr('src_add_url_prompt', { kind: kindRaw.toUpperCase() }),
            tr,
            `src:a:${channelId}`,
          ),
        };
      }

      case 'v': {
        const sourceId = parsePosInt(parts[2], 0);
        const { source, channel } = await this.deps.sources.getSourceForActor(user.id, sourceId);
        return { view: renderSourceDetail(source, channel, tr) };
      }

      case 't': {
        const sourceId = parsePosInt(parts[2], 0);
        await this.deps.api
          .call('sendChatAction', { chat_id: user.id, action: 'typing' })
          .catch(() => undefined);
        const res = await this.deps.sources.testSource(user.id, sourceId);
        return {
          view: renderSourceTestResult(res, tr),
          toast: tr('toast_src_tested', { count: res.foundCount }),
        };
      }

      case 'p': {
        const sourceId = parsePosInt(parts[2], 0);
        await this.deps.api
          .call('sendChatAction', { chat_id: user.id, action: 'typing' })
          .catch(() => undefined);
        const res = await this.deps.sources.pollSourceManual(user.id, sourceId);
        const { source, channel } = await this.deps.sources.getSourceForActor(user.id, sourceId);
        const toast =
          res.status === 'ok'
            ? tr('src_poll_ok_toast', { inserted: res.insertedCount, dups: res.duplicateCount })
            : res.status === 'not_modified'
              ? tr('src_poll_not_modified')
              : tr('src_poll_err_toast', { error: res.error ?? res.reason ?? 'unknown' });
        return {
          view: renderSourceDetail(source, channel, tr),
          toast,
          alert: res.status === 'error',
        };
      }

      case 'g': {
        const sourceId = parsePosInt(parts[2], 0);
        const { source, channel } = await this.deps.sources.getSourceForActor(user.id, sourceId);
        const updated = await this.deps.sources.updateSource(user.id, sourceId, {
          isActive: !source.isActive,
        });
        return {
          view: renderSourceDetail(updated, channel, tr),
          toast: updated.isActive ? tr('toast_enabled') : tr('toast_paused'),
        };
      }

      case 'iv': {
        const sourceId = parsePosInt(parts[2], 0);
        const { source, channel } = await this.deps.sources.getSourceForActor(user.id, sourceId);
        const idx = POLL_INTERVAL_CYCLE.indexOf(
          source.pollIntervalSec as (typeof POLL_INTERVAL_CYCLE)[number],
        );
        const nextInterval = POLL_INTERVAL_CYCLE[(idx + 1) % POLL_INTERVAL_CYCLE.length]!;
        const updated = await this.deps.sources.updateSource(user.id, sourceId, {
          pollIntervalSec: nextInterval,
        });
        return {
          view: renderSourceDetail(updated, channel, tr),
          toast: tr('toast_saved'),
        };
      }

      case 'fa': {
        const sourceId = parsePosInt(parts[2], 0);
        const { source, channel } = await this.deps.sources.getSourceForActor(user.id, sourceId);
        const updated = await this.deps.sources.updateSource(user.id, sourceId, {
          config: { fetchFullArticle: !source.config.fetchFullArticle },
        });
        return {
          view: renderSourceDetail(updated, channel, tr),
          toast: updated.config.fetchFullArticle ? tr('toast_enabled') : tr('toast_paused'),
        };
      }

      case 'c': {
        const sourceId = parsePosInt(parts[2], 0);
        const { source } = await this.deps.sources.getSourceForActor(user.id, sourceId);
        await this.deps.dialogs.set(user.id, { kind: 'source_edit_config', sourceId });
        return {
          view: renderPrompt(
            tr('src_config_prompt', { name: source.name, kind: source.kind.toUpperCase() }),
            tr,
            `src:v:${sourceId}`,
          ),
        };
      }

      case 'k': {
        const sourceId = parsePosInt(parts[2], 0);
        const { source } = await this.deps.sources.getSourceForActor(user.id, sourceId);
        await this.deps.dialogs.set(user.id, { kind: 'source_edit_creds', sourceId });
        return {
          view: renderPrompt(
            tr('src_creds_prompt', { name: source.name }),
            tr,
            `src:v:${sourceId}`,
          ),
        };
      }

      case 'd': {
        const sourceId = parsePosInt(parts[2], 0);
        const { source } = await this.deps.sources.getSourceForActor(user.id, sourceId);
        return { view: renderSourceDeleteConfirm(source, tr) };
      }

      case 'dc': {
        const sourceId = parsePosInt(parts[2], 0);
        const channel = await this.deps.sources.deleteSource(user.id, sourceId);
        const list = await this.deps.sources.listChannelSources(user.id, channel.id, 1);
        return {
          view: renderChannelSourcesList(channel, list.page, list.limit, tr),
          toast: tr('src_deleted_ok'),
        };
      }

      case 'i': {
        const channelId = parsePosInt(parts[2], 0);
        const page = parsePosInt(parts[3], 1);
        const [ch, items] = await Promise.all([
          this.deps.channels.getChannelForActor(user.id, channelId),
          this.deps.sources.listChannelItems(user.id, channelId, 'all', page),
        ]);
        return { view: renderDiscoveredItems(ch, items, tr) };
      }

      default:
        throw new DomainError('NOT_FOUND', 'Unknown source action.');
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

    switch (dialog.kind) {
      case 'source_add_url': {
        let name: string | undefined;
        let url = text;
        const pipeIdx = text.indexOf('|');
        if (pipeIdx > 0) {
          name = text.slice(0, pipeIdx).trim() || undefined;
          url = text.slice(pipeIdx + 1).trim();
        }
        const created = await this.deps.sources.createSource(user.id, dialog.channelId, {
          name,
          kind: dialog.sourceKind,
          url,
        });
        const channel = await this.deps.channels.getChannelForActor(user.id, dialog.channelId);
        await this.deps.dialogs.clear(user.id);
        return renderSourceDetail(
          created,
          channel,
          tr,
          tr('src_created_ok', { name: created.name }),
        );
      }

      case 'source_edit_config': {
        const patch = parseConfigPatchInput(text);
        const updated = await this.deps.sources.updateSource(user.id, dialog.sourceId, {
          config: patch,
        });
        const channel = await this.deps.channels.getChannelForActor(user.id, updated.channelId);
        await this.deps.dialogs.clear(user.id);
        return renderSourceDetail(updated, channel, tr, tr('src_config_saved'));
      }

      case 'source_edit_creds': {
        // Best-effort deletion of user's message carrying raw credentials for OPSEC hygiene
        if (typeof message.message_id === 'number') {
          await this.deps.api
            .call('deleteMessage', { chat_id: chatId, message_id: message.message_id })
            .catch(() => undefined);
        }
        const creds = parseCredentialsInput(text);
        const updated = await this.deps.sources.setSourceCredentials(
          user.id,
          dialog.sourceId,
          creds,
        );
        const channel = await this.deps.channels.getChannelForActor(user.id, updated.channelId);
        await this.deps.dialogs.clear(user.id);
        const banner = creds ? tr('src_creds_saved') : tr('src_creds_cleared');
        return renderSourceDetail(updated, channel, tr, banner);
      }

      default:
        return null;
    }
  }
}

export function parseConfigPatchInput(input: string): Partial<SourceConfig> {
  const lines = input
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    throw new DomainError('VALIDATION', 'Provide at least one key=value line.');
  }
  const patch: Record<string, unknown> = {};
  for (const line of lines) {
    const eq = line.indexOf('=');
    if (eq <= 0) {
      throw new DomainError('VALIDATION', `Invalid line "${line}". Expected key=value format.`);
    }
    const key = line.slice(0, eq).trim() as keyof SourceConfig;
    const rawVal = line.slice(eq + 1).trim();

    if (key === 'maxItemsPerPoll' || key === 'maxSubSitemaps' || key === 'maxFullArticleFetches') {
      const n = Number(rawVal);
      if (!Number.isInteger(n)) {
        throw new DomainError('VALIDATION', `"${key}" must be an integer.`);
      }
      patch[key] = n;
    } else if (key === 'fetchFullArticle') {
      patch[key] =
        rawVal.toLowerCase() === 'true' || rawVal === '1' || rawVal.toLowerCase() === 'on';
    } else if (key === 'apiMethod') {
      const up = rawVal.toUpperCase();
      if (up !== 'GET' && up !== 'POST') {
        throw new DomainError('VALIDATION', 'apiMethod must be GET or POST.');
      }
      patch[key] = up;
    } else if (STRING_CONFIG_KEYS.has(key)) {
      patch[key] = rawVal.toLowerCase() === 'clear' ? null : rawVal;
    } else {
      throw new DomainError('VALIDATION', `Unknown extractor option "${key}".`);
    }
  }
  return patch as Partial<SourceConfig>;
}

export function parseCredentialsInput(input: string): SourceCredentials | null {
  const trimmed = input.trim();
  if (!trimmed || trimmed.toLowerCase() === 'clear') return null;

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('bearer ')) {
    const token = trimmed.slice(7).trim();
    if (!token) throw new DomainError('VALIDATION', 'Bearer token cannot be empty.');
    return { authType: 'bearer', token };
  }
  if (lower.startsWith('header ')) {
    const rest = trimmed.slice(7).trim();
    const colon = rest.indexOf(':');
    if (colon <= 0) {
      throw new DomainError('VALIDATION', 'Expected "header Header-Name: value".');
    }
    const headerName = rest.slice(0, colon).trim();
    const token = rest.slice(colon + 1).trim();
    if (!headerName || !token) {
      throw new DomainError('VALIDATION', 'Header name and value are required.');
    }
    return { authType: 'api_key_header', headerName, token };
  }
  if (lower.startsWith('basic ')) {
    const rest = trimmed.slice(6).trim();
    const colon = rest.indexOf(':');
    if (colon < 0) {
      throw new DomainError('VALIDATION', 'Expected "basic username:password".');
    }
    return {
      authType: 'basic',
      username: rest.slice(0, colon),
      password: rest.slice(colon + 1),
    };
  }

  throw new DomainError(
    'VALIDATION',
    'Use "bearer <token>", "header <Name>: <value>", "basic <user>:<pass>", or "clear".',
  );
}

function parsePosInt(raw: string | undefined, fallback: number): number {
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : fallback;
}
