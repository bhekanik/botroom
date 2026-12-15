import type { SearchKind, SearchResult } from './search-api';

export type Target = {
  botId: string;
  chatId: string | null;
  at: string | null;
  panel: 'work' | 'library' | 'memory' | null;
};

const PANEL: Partial<Record<SearchKind, NonNullable<Target['panel']>>> = {
  work_item: 'work',
  artifact: 'library',
  knowledge: 'memory',
  constraint: 'memory',
  proposal: 'memory',
};

export function targetOf(result: SearchResult): Target | null {
  if (!result.botId) return null;
  const panel = PANEL[result.kind] ?? null;
  return { botId: result.botId, chatId: result.chatId, at: panel ? null : result.anchor, panel };
}
