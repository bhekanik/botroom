import { CommandList } from '@/components/ui/command';
import type { Bot } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { ActionGroup } from './ActionGroup';
import { AskGroup } from './AskGroup';
import { setPaletteOpen } from './open';
import type { Action } from './palette-actions';
import { RoomGroup } from './RoomGroup';
import { SearchGroup, type SearchGroupProps } from './SearchGroup';
import { SearchStatus } from './SearchStatus';
import type { usePaletteResults } from './use-palette-results';

export function PaletteList({
  query,
  results,
  actions,
  busy,
  onQuery,
  onSend,
  onOpen,
  onSeeAll,
}: {
  query: string;
  results: ReturnType<typeof usePaletteResults>;
  actions: readonly Action[];
  busy: boolean;
  onQuery: (query: string) => void;
  onSend: (bot: Bot, message: string) => void;
} & Pick<SearchGroupProps, 'onOpen' | 'onSeeAll'>) {
  const { openBot, openGroup } = useWorkspace();
  const { ask, askable, bots, groups, found } = results;
  const shown = ask ? [] : actions;
  const leaveFor = (open: (id: string) => void) => (id: string) => {
    setPaletteOpen(false);
    open(id);
  };
  return (
    <>
      <CommandList className="max-h-[min(420px,60dvh)]">
        {ask && (
          <AskGroup
            ask={ask}
            askable={askable}
            busy={busy}
            onPick={(bot) => onQuery(`@${bot.name} `)}
            onSend={onSend}
          />
        )}
        <RoomGroup
          bots={bots}
          groups={groups}
          query={query}
          onBot={leaveFor(openBot)}
          onGroup={leaveFor(openGroup)}
        />
        <SearchGroup found={found} onOpen={onOpen} onSeeAll={onSeeAll} />
        <ActionGroup actions={shown} busy={busy} />
      </CommandList>
      {!ask && (
        <SearchStatus
          found={found}
          nothing={!bots.length && !groups.length && !shown.length && !found.results?.length}
        />
      )}
    </>
  );
}
