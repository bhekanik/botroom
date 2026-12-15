import { Send } from 'lucide-react';
import { CommandGroup, CommandItem } from '@/components/ui/command';
import type { Bot } from '@/data';
import { Face } from '@/workspace-context';
import { Glyph } from './Glyph';
import { ITEM } from './item-class';
import { searchBots, type Ask } from './search';

export function AskGroup({
  ask,
  askable,
  busy,
  onPick,
  onSend,
}: {
  ask: Ask;
  askable: readonly Bot[];
  busy: boolean;
  onPick: (bot: Bot) => void;
  onSend: (bot: Bot, message: string) => void;
}) {
  return (
    <CommandGroup heading="Ask directly">
      {ask.bot ? (
        <AskRow bot={ask.bot} message={ask.message} busy={busy} onSend={onSend} />
      ) : (
        searchBots(askable, ask.prefix).map((bot) => (
          <CommandItem
            className={ITEM}
            key={bot.id}
            value={`ask-pick:${bot.id}`}
            onSelect={() => onPick(bot)}
          >
            <Glyph>
              <Face botId={bot.id} size={20} decorative className="size-5" />
            </Glyph>
            <span className="min-w-0 flex-1 truncate">Ask {bot.name}…</span>
          </CommandItem>
        ))
      )}
    </CommandGroup>
  );
}

function AskRow({
  bot,
  message,
  busy,
  onSend,
}: {
  bot: Bot;
  message: string;
  busy: boolean;
  onSend: (bot: Bot, message: string) => void;
}) {
  return (
    <CommandItem
      className={ITEM}
      value={`ask:${bot.id}`}
      disabled={busy || !message}
      onSelect={() => message && onSend(bot, message)}
    >
      <Glyph>
        <Face botId={bot.id} size={20} decorative className="size-5" />
      </Glyph>
      <span className="min-w-0 flex-1 truncate">
        {message ? (
          <>
            Ask {bot.name}: <span className="text-muted-foreground">{message}</span>
          </>
        ) : (
          <span className="text-muted-foreground">Type what to ask {bot.name}</span>
        )}
      </span>
      {message && <Send className="text-muted-foreground" strokeWidth={1.75} />}
    </CommandItem>
  );
}
