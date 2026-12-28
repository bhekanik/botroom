import type { ReactNode } from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { cn } from '@/lib';
import type { Bot } from '@/data';
import { SHORTCUTS, ariaKeys, keyText } from '@/shortcuts';
import { BOT_ATTENTION_LABELS, RailTip } from '@/components';
import { Face } from '@/workspace-context';
import { setSidebarCollapsed } from '@/workspace-context';
import { useBotRowSignals } from './use-bot-row-signals';
import { useWarmRow } from './use-warm-row';
import { Button } from '@/components/ui/button';

export function SidebarToggle({ rail }: { rail: boolean }) {
  const label = rail ? 'Expand sidebar' : 'Collapse sidebar';
  const keys = SHORTCUTS.sidebar.keys[0];
  const Icon = rail ? PanelLeftOpen : PanelLeftClose;
  return (
    <RailTip label={label} keys={keyText(keys)}>
      <Button
        aria-label={label}
        data-sidebar-toggle=""
        aria-keyshortcuts={ariaKeys(keys)}
        onClick={() => setSidebarCollapsed(!rail)}
        variant="sidebar"
        size={rail ? 'icon-xl' : 'icon-lg'}
        className="rounded-lg"
      >
        <Icon className="size-4" strokeWidth={1.75} />
      </Button>
    </RailTip>
  );
}

export function RailBotRow({
  bot,
  lead,
  pinned,
  selected,
  onOpen,
}: {
  bot: Bot;
  lead: ReactNode;
  pinned: boolean;
  selected: boolean;
  onOpen: () => void;
}) {
  const warm = useWarmRow(bot.id);
  const { current, signal, waiting, pulse, pulseStyle, active } = useBotRowSignals(bot, selected);
  const words = waiting?.label ?? (signal && BOT_ATTENTION_LABELS[signal]);
  const name = [
    bot.name,
    words,
    bot.roster?.pinned && 'Pinned',
    !waiting && active && current.label,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <li>
      {lead}
      <div className="relative flex justify-center py-0.5">
        {selected && (
          <span
            aria-hidden
            className="selection-bar absolute -left-2.5 top-[10px] h-[28px] w-[3px] rounded-r-full bg-bot"
          />
        )}
        <RailTip label={words ? `${bot.name} · ${words}` : bot.name}>
          <Button
            data-bot-row={bot.id}
            onClick={onOpen}
            {...warm.pointer}
            onFocus={warm.soon}
            onBlur={warm.stop}
            aria-current={selected ? 'page' : undefined}
            aria-label={name}
            style={pulseStyle}
            variant="sidebar"
            size="icon-xl"
            className={cn(
              'relative size-11',
              selected ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent/60',
              pulse && 'animate-pulse-bot',
            )}
          >
            <Face botId={bot.id} size={pinned ? 38 : 32} className="roster-face" decorative />
            {signal && (
              <span
                aria-hidden
                data-kind={signal}
                className="bot-attention-dot absolute top-1 right-1 size-2.5 rounded-full ring-2 ring-sidebar"
              />
            )}
          </Button>
        </RailTip>
      </div>
    </li>
  );
}
