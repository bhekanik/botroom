import { useSearchResults, useSearchSession } from '@/search';
import { canAsk } from '@/sharing';
import { useWorkspace } from '@/workspace-context';
import { parseAsk, searchBots, searchGroups } from './search';

const PALETTE_RESULTS = 6;

const SEARCH_FILTERS = { limit: PALETTE_RESULTS };

export function usePaletteResults(query: string, open: boolean) {
  const { state } = useWorkspace();
  const askable = state.bots.filter((bot) => canAsk(state, bot));
  const ask = parseAsk(query, askable);
  const found = useSearchResults(ask ? '' : query, SEARCH_FILTERS);
  const session = useSearchSession(found.active, open);
  return {
    askable,
    ask,
    bots: ask ? [] : searchBots(state.bots, query),
    groups: ask ? [] : searchGroups(state.groups, query),
    found,
    session,
  };
}
