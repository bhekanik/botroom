import { useState, type ReactNode } from 'react';
import { Users } from 'lucide-react';
import { conversationPreview, rosterMessageTime, type Bot } from '@/data';
import { sharingLine } from '@/sharing';
import { cn, unbrokenCount } from '@/lib';
import { BotAttentionDot } from '@/components';
import { Face } from '@/workspace-context';
import { BotPinMenu } from './BotPinMenu';
import { useBotRowSignals } from './use-bot-row-signals';
import { useWarmRow } from './use-warm-row';
import { Button } from '@/components/ui/button';

export function BotRow({
  bot,
  lead,
  pinned,
  pair,
  selected,
  onOpen,
  onMenuChange,
}: {
  bot: Bot;
  lead: ReactNode;
  pinned: boolean;
  pair: boolean;
  selected: boolean;
  onOpen: () => void;
  onMenuChange: (open: boolean) => void;
}) {
  const signals = useBotRowSignals(bot, selected);
  const { state, signal, waiting, pulse, pulseStyle } = signals;
  const [focused, setFocused] = useState(false);
  const warm = useWarmRow(bot.id);
  return (
    <li className={cn(pinned && 'pinned-bot', pair && 'pin-pair')}>
      {lead}
      <div
        className={cn(
          'group relative flex flex-wrap items-center rounded-[10px] transition-colors duration-[120ms] ease-[var(--ease-quiet)]',
          selected ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent/60',
        )}
      >
        {selected && (
          <span
            aria-hidden
            className="selection-bar absolute -left-3 top-3 h-[28px] w-[3px] rounded-r-full bg-bot"
          />
        )}
        <Button
          data-bot-row={bot.id}
          onClick={onOpen}
          {...warm.pointer}
          onFocus={(event) => {
            setFocused(event.currentTarget.matches(':focus-visible'));
            warm.soon();
          }}
          onBlur={() => {
            setFocused(false);
            warm.stop();
          }}
          aria-current={selected ? 'page' : undefined}
          style={pulseStyle}
          variant="bare"
          className={cn(
            'flex min-h-[52px] min-w-0 flex-1 items-center gap-3 rounded-[10px] py-1 pl-5 pr-2.5 text-left [@media(hover:none)]:pr-1 transition-colors duration-[120ms] ease-[var(--ease-quiet)]',
            pulse && 'animate-pulse-bot',
          )}
        >
          <Face
            botId={bot.id}
            size={pinned ? 48 : 32}
            className="roster-face shrink-0"
            decorative
          />
          <span className="roster-words flex min-w-0 flex-1 flex-col">
            <RowTitle bot={bot} unread={signal === 'reply'} timezone={state.settings.timezone}>
              <BotAttentionDot kind={signal} focused={focused} named={!!waiting} />
            </RowTitle>
            <RowPreview pinned={pinned} botId={bot.id} signals={signals} />
          </span>
        </Button>
        <BotPinMenu
          key={`${state.attention?.context ?? ''}:${bot.id}`}
          bot={bot}
          pinned={pinned}
          onOpenChange={onMenuChange}
        />
      </div>
    </li>
  );
}

function RowTitle({
  bot,
  unread,
  timezone,
  children,
}: {
  bot: Bot;
  unread: boolean;
  timezone: string | null;
  children: ReactNode;
}) {
  const shared = sharingLine(bot.access ?? null);
  const time = rosterMessageTime(bot.roster?.lastMessageAt, timezone);
  return (
    <span className="roster-title flex min-w-0 items-center gap-1.5">
      <span
        title={bot.name}
        className={cn('roster-name truncate text-base', unread ? 'font-semibold' : 'font-medium')}
      >
        {bot.name}
      </span>
      {children}
      {shared && (
        <Users
          role="img"
          aria-label={shared}
          className="size-3 shrink-0 text-muted-foreground"
          strokeWidth={2}
        />
      )}
      {bot.roster?.pinned && <span className="sr-only">, Pinned, </span>}
      {time && (
        <time
          dateTime={time.iso}
          title={time.full}
          className="ml-auto max-w-20 shrink-0 truncate text-[11px] font-normal text-muted-foreground [@media(hover:hover)]:group-hover:invisible [@media(hover:hover)]:group-focus-within:invisible [@media(hover:hover)]:group-has-aria-expanded:invisible"
        >
          {time.label}
          {bot.roster?.pinned && <span className="sr-only">, </span>}
        </time>
      )}
    </span>
  );
}

function RowPreview({
  pinned,
  botId,
  signals: { state, current, signal, waiting, active },
}: {
  pinned: boolean;
  botId: string;
  signals: ReturnType<typeof useBotRowSignals>;
}) {
  const text = waiting?.label ?? (active ? current.label : conversationPreview(state, botId));
  const tone = !waiting
    ? 'text-muted-foreground'
    : signal === 'failure'
      ? 'text-destructive'
      : 'font-medium text-foreground';
  return (
    <span
      title={text}
      className={cn(
        'roster-preview text-sm',
        waiting ? !pinned && 'line-clamp-2' : 'truncate',
        tone,
      )}
    >
      {unbrokenCount(text)}
    </span>
  );
}
