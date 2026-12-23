import type { ReactNode } from 'react';
import {
  TriggerMenu,
  TriggerMenuContent,
  TriggerMenuItem,
  TriggerMenuList,
} from '@/components/ui/trigger-menu';
import { Face } from '@/workspace-context';
import { mentionMatches, type MentionBot } from './mention-menu';

const MAX_QUERY = 40;

export function MentionMenu({
  bots,
  label,
  onOpenChange,
  children,
}: {
  bots: readonly MentionBot[];
  label: string;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <TriggerMenu
      triggers={
        bots.length ? [{ char: '@', spaces: true, maxLength: MAX_QUERY, filter: false }] : []
      }
      onOpenChange={onOpenChange}
    >
      {children}
      <TriggerMenuContent side="top" align="start">
        <TriggerMenuList aria-label={label}>
          {({ query }) =>
            mentionMatches(bots, query).map((bot) => (
              <TriggerMenuItem
                key={bot.id}
                value={bot.id}
                label={bot.name}
                className="h-9 gap-2.5 text-base pointer-coarse:h-11"
              >
                <Face botId={bot.id} size={22} decorative />
                <span className="truncate">{bot.name}</span>
              </TriggerMenuItem>
            ))
          }
        </TriggerMenuList>
      </TriggerMenuContent>
    </TriggerMenu>
  );
}
