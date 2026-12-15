import type { ReactNode } from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { cn } from '@/lib';
import type { Bot } from '@/data';
import { SHORTCUTS, ariaKeys, keyText } from '@/shortcuts';
import { BOT_ATTENTION_LABELS, RailTip, railButton } from '@/components';
import { Face } from '@/workspace-context';
import { setSidebarCollapsed } from '@/workspace-context';
import { useBotRowSignals } from './use-bot-row-signals';
import { useWarmRow } from './use-warm-row';

export function SidebarToggle({ rail }: { rail: boolean }) {
  const label = rail ? 'Expand sidebar' : 'Collapse sidebar';
  const keys = SHORTCUTS.sidebar.keys[0];
  const Icon = rail ? PanelLeftOpen : PanelLeftClose;
  return (
    <RailTip label={label} keys={keyText(keys)}>
      <button
        type="button"
        aria-label={label}
        aria-keyshortcuts={ariaKeys(keys)}
        onClick={() => setSidebarCollapsed(!rail)}
        className={cn(railButton, !rail && 'size-9')}
      >
        <Icon className="size-4" strokeWidth={1.75} />
      </button>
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
            className="absolute -left-2.5 top-[10px] h-[28px] w-[3px] rounded-r-full bg-bot"
          />
        )}
        <RailTip label={words ? `${bot.name} · ${words}` : bot.name}>
          <button
            type="button"
            data-bot-row
            onClick={onOpen}
            {...warm.pointer}
            onFocus={warm.soon}
            onBlur={warm.stop}
            aria-current={selected ? 'page' : undefined}
            aria-label={name}
            style={pulseStyle}
            className={cn(
              railButton,
              'size-11',
              selected ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent/60',
              pulse && 'animate-pulse-bot',
            )}
          >
            <Face botId={bot.id} size={pinned ? 38 : 32} decorative />
            {signal && (
              <span
                aria-hidden
                data-kind={signal}
                className="bot-attention-dot absolute top-1 right-1 size-2.5 rounded-full ring-2 ring-sidebar"
              />
            )}
          </button>
        </RailTip>
      </div>
    </li>
  );
}
