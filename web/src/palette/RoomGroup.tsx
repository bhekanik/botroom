import { Users } from 'lucide-react';
import { CommandGroup, CommandItem } from '@/components/ui/command';
import type { Bot, WorkspaceState } from '@/data';
import { Face, useWorkspace } from '@/workspace-context';
import { Glyph } from './Glyph';
import { ITEM } from './item-class';
import { formerMatch } from './search';

export function RoomGroup({
  bots,
  groups,
  query,
  onBot,
  onGroup,
}: {
  bots: readonly Bot[];
  groups: WorkspaceState['groups'];
  query: string;
  onBot: (id: string) => void;
  onGroup: (id: string) => void;
}) {
  if (!bots.length && !groups.length) return null;
  return (
    <CommandGroup heading="Bots and groups">
      {bots.map((bot) => (
        <BotRow key={bot.id} bot={bot} formerly={formerMatch(bot, query)} onSelect={onBot} />
      ))}
      {groups.map((group) => (
        <CommandItem
          className={ITEM}
          key={group.id}
          value={`group:${group.id}`}
          onSelect={() => onGroup(group.id)}
        >
          <Glyph>
            <Users strokeWidth={1.75} />
          </Glyph>
          <span className="min-w-0 flex-1 truncate">{group.name}</span>
          <span className="max-w-[45%] truncate text-xs text-muted-foreground">
            {group.bots.length === 1 ? '1 bot' : `${group.bots.length} bots`}
          </span>
        </CommandItem>
      ))}
    </CommandGroup>
  );
}

function BotRow({
  bot,
  formerly,
  onSelect,
}: {
  bot: Bot;
  formerly: string | null;
  onSelect: (id: string) => void;
}) {
  const { activity } = useWorkspace();
  return (
    <CommandItem className={ITEM} value={`bot:${bot.id}`} onSelect={() => onSelect(bot.id)}>
      <Glyph>
        <Face botId={bot.id} size={20} decorative className="size-5" />
      </Glyph>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{bot.name}</span>
        {formerly && (
          <span className="truncate text-xs text-muted-foreground">Formerly {formerly}</span>
        )}
      </span>
      <span className="max-w-[45%] truncate text-xs text-muted-foreground">
        {activity(bot.id).label}
      </span>
    </CommandItem>
  );
}
