import { Pin } from 'lucide-react';
import { GroupsSection } from '@/groups';
import { rosterBots } from '@/sharing';
import { useWorkspace } from '@/workspace-context';
import { usePinnedRoster } from './bot-pins';
import { BotRow } from './BotRow';
import { useRosterHold } from './use-roster-hold';
import './pinned-bots.css';
import { Separator } from '@/components/ui/separator';

export function BotList({ rail }: { rail: boolean }) {
  const { state, botId, openBot, narrow } = useWorkspace();
  const incoming = usePinnedRoster(rosterBots(state), state.attention?.context ?? '');
  const { bots, pinned, menuChange, listProps } = useRosterHold(incoming, state.attention?.context);
  const count = bots.filter((bot) => pinned.has(bot.id)).length;
  const paired = count - (count % 2);
  return (
    <div className={rail ? 'px-2.5' : paired ? 'pin-roster px-3' : 'px-3'} {...listProps}>
      {rail && (
        <Separator aria-hidden className="mx-auto mb-1.5 data-horizontal:w-6 bg-sidebar-border" />
      )}
      {!rail && count > 0 && (
        <h2 className="flex items-center gap-1.5 px-2.5 pt-3 pb-1 text-sm font-medium">
          <Pin
            aria-hidden
            className="size-[13px] rotate-[34deg] text-muted-foreground"
            strokeWidth={1.75}
          />
          Pinned
        </h2>
      )}
      <ul role="list">
        {bots.map((bot, index) => {
          const recent = count > 0 && index === count;
          return (
            <BotRow
              key={bot.id}
              bot={bot}
              pinned={pinned.has(bot.id)}
              selected={!narrow && bot.id === botId}
              onOpen={() => openBot(bot.id, rail ? 'attention' : 'conversation')}
              rail={rail}
              pair={index < paired}
              lead={
                recent &&
                (rail ? (
                  <Separator
                    aria-hidden
                    className="mx-auto my-1.5 data-horizontal:w-6 bg-sidebar-border"
                  />
                ) : (
                  <h2 className="mt-2.5 border-t border-sidebar-border px-2.5 pt-3 pb-1 text-sm font-medium">
                    Recent
                  </h2>
                ))
              }
              onMenuChange={menuChange}
            />
          );
        })}
        <GroupsSection rail={rail} />
      </ul>
    </div>
  );
}
