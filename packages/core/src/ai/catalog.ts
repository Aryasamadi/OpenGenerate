import { normalizePage, type PageResult } from '../storage/repositories.js';
import type { RemoteModelInfo } from './types.js';

export interface CatalogFilterChip {
  key: string;
  label: string;
  count: number;
}

export interface CatalogSearchResult {
  page: PageResult<RemoteModelInfo & { catalogIndex: number }>;
  totalCatalog: number;
  families: CatalogFilterChip[];
  query: string | null;
  family: string | null;
}

/**
 * Derive smart quick-filter family chips from any remote model catalog
 * (e.g., `free`, `openai`, `anthropic`, `google`, `deepseek`, `meta-llama`, `gpt`, `claude`, `gemini`).
 */
export function extractCatalogFamilies(models: readonly RemoteModelInfo[]): CatalogFilterChip[] {
  const counts = new Map<string, number>();
  let freeCount = 0;

  for (const m of models) {
    if (m.isFree) freeCount++;
    const fam = detectModelFamily(m);
    if (fam) counts.set(fam, (counts.get(fam) ?? 0) + 1);
  }

  const chips: CatalogFilterChip[] = [];
  if (freeCount > 0 && freeCount < models.length) {
    chips.push({ key: 'free', label: '🆓 Free', count: freeCount });
  }

  const sorted = [...counts.entries()]
    .filter(([, n]) => n >= 1)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  // Only show family chips when there are 2+ distinct families to filter across
  if (sorted.length >= 2) {
    for (const [key, count] of sorted.slice(0, 6)) {
      chips.push({ key, label: formatFamilyLabel(key), count });
    }
  }

  return chips;
}

function detectModelFamily(m: RemoteModelInfo): string | null {
  const idLower = m.id.toLowerCase();
  // Provider-prefixed catalogs like OpenRouter (`openai/gpt-4o`, `anthropic/claude-3.5`)
  if (idLower.includes('/')) {
    const prefix = idLower.split('/')[0]!;
    if (prefix) return prefix;
  }
  const knownPrefixes = [
    'gpt',
    'o1',
    'o3',
    'o4',
    'claude',
    'gemini',
    'gemma',
    'deepseek',
    'llama',
    'qwen',
    'mistral',
    'mixtral',
    'grok',
    'command',
  ];
  for (const p of knownPrefixes) {
    if (idLower.startsWith(p)) return p;
  }
  if (m.ownedBy) return m.ownedBy.toLowerCase();
  return null;
}

function formatFamilyLabel(key: string): string {
  if (key.length <= 3) return key.toUpperCase();
  return `${key[0]!.toUpperCase()}${key.slice(1)}`;
}

/**
 * Multi-token ranked search + family filter + pagination over a remote provider's model catalog.
 * Preserves each model's stable `catalogIndex` so compact Telegram callback_data (`ai:bt:<pid>:<idx>`)
 * works reliably even for 60+ char model IDs.
 */
export function filterAndPaginateCatalog(
  catalog: readonly RemoteModelInfo[],
  opts: {
    query?: string | null;
    family?: string | null;
    page?: number;
    pageSize?: number;
  },
): CatalogSearchResult {
  const families = extractCatalogFamilies(catalog);
  const query = opts.query?.trim() || null;
  const family = opts.family?.trim().toLowerCase() || null;
  const pageSize = opts.pageSize ?? 8;

  const indexed = catalog.map((m, catalogIndex) => ({ ...m, catalogIndex }));

  let filtered = indexed;
  if (family) {
    if (family === 'free') {
      filtered = filtered.filter((m) => m.isFree);
    } else {
      filtered = filtered.filter((m) => detectModelFamily(m) === family);
    }
  }

  if (query) {
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    const scored: Array<{ item: RemoteModelInfo & { catalogIndex: number }; score: number }> = [];
    for (const item of filtered) {
      const idLow = item.id.toLowerCase();
      const nameLow = item.displayName.toLowerCase();
      const ownerLow = (item.ownedBy ?? '').toLowerCase();
      const haystack = `${idLow} ${nameLow} ${ownerLow} ${item.isFree ? 'free' : ''}`;

      let allMatch = true;
      let score = 0;
      for (const tok of tokens) {
        if (!haystack.includes(tok)) {
          allMatch = false;
          break;
        }
        if (idLow === tok) score += 100;
        else if (idLow.startsWith(tok)) score += 50;
        else if (idLow.includes(`/${tok}`) || idLow.includes(`-${tok}`)) score += 30;
        else if (idLow.includes(tok)) score += 20;
        else if (nameLow.includes(tok)) score += 12;
        else score += 5;
      }
      if (allMatch) {
        // Slight preference for shorter, canonical model IDs when scores tie
        scored.push({ item, score: score * 1000 - item.id.length });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    filtered = scored.map((s) => s.item);
  }

  const total = filtered.length;
  const norm = normalizePage(opts.page ?? 1, total, pageSize);
  const pageItems = filtered.slice(norm.offset, norm.offset + pageSize);

  return {
    page: {
      items: pageItems,
      total,
      page: norm.page,
      pageSize,
      totalPages: norm.totalPages,
    },
    totalCatalog: catalog.length,
    families,
    query,
    family,
  };
}
