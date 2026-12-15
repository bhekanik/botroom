import { useId, useState, type KeyboardEvent } from 'react';
import { cn } from '@/lib';
import { Face } from '@/workspace-context';
import {
  insertMention,
  mentionMatches,
  mentionQuery,
  type MentionBot,
  type MentionQuery,
} from './mention-menu';

export function useMentionMenu<B extends MentionBot>({
  bots,
  onInsert,
}: {
  bots: readonly B[];
  onInsert: (value: string, caret: number, bot: B) => void;
}) {
  const id = useId();
  const [query, setQuery] = useState<MentionQuery | null>(null);
  const [active, setActive] = useState(0);
  const matches = query ? mentionMatches(bots, query.query) : [];
  const open = matches.length > 0;
  const index = Math.min(active, Math.max(matches.length - 1, 0));

  const track = (value: string, caret: number) => {
    const next = bots.length ? mentionQuery(value, caret) : null;
    if (next?.query !== query?.query || next?.start !== query?.start) setActive(0);
    setQuery(next);
  };
  const close = () => setQuery(null);
  const pick = (text: string, bot: B) => {
    if (!query) return;
    const { value, caret } = insertMention(text, query, bot.name);
    setQuery(null);
    onInsert(value, caret, bot);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || event.nativeEvent.isComposing) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((index + step + matches.length) % matches.length);
      return true;
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      pick(event.currentTarget.value, matches[index]!);
      return true;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return true;
    }
    return false;
  };
  const optionId = (botId: string) => `${id}-${botId}`;
  const fieldProps = {
    'aria-autocomplete': 'list' as const,
    'aria-controls': open ? `${id}-list` : undefined,
    'aria-activedescendant': open ? optionId(matches[index]!.id) : undefined,
  };
  return {
    id,
    open,
    matches,
    index,
    setActive,
    track,
    close,
    pick,
    onKeyDown,
    optionId,
    fieldProps,
  };
}

export function MentionMenu<B extends MentionBot>({
  menu,
  text,
  label,
}: {
  menu: {
    id: string;
    open: boolean;
    matches: B[];
    index: number;
    setActive: (index: number) => void;
    pick: (text: string, bot: B) => void;
    optionId: (botId: string) => string;
  };
  text: string;
  label: string;
}) {
  if (!menu.open) return null;
  return (
    <ul
      id={`${menu.id}-list`}
      role="listbox"
      aria-label={label}
      className="absolute bottom-full left-3 z-20 mb-2 max-h-72 w-72 max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-[12px] border border-border bg-popover p-1.5 shadow-float sm:left-4"
    >
      {menu.matches.map((bot, index) => (
        <li
          key={bot.id}
          id={menu.optionId(bot.id)}
          role="option"
          aria-selected={index === menu.index}
          onMouseDown={(event) => {
            event.preventDefault();
            menu.pick(text, bot);
          }}
          onMouseEnter={() => menu.setActive(index)}
          className={cn(
            'flex h-9 cursor-default items-center gap-2.5 rounded-[8px] px-2 text-base text-foreground',
            index === menu.index && 'bg-accent',
          )}
        >
          <Face botId={bot.id} size={22} decorative />
          <span className="truncate">{bot.name}</span>
        </li>
      ))}
    </ul>
  );
}
