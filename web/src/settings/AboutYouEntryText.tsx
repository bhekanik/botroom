import { Pin } from 'lucide-react';
import type { AboutYouEntry } from '../../../contracts/generated/api-types.generated.ts';
import { useWorkspace } from '@/workspace-context';
import { sourceWords, whyWords } from './about-you-data';
import { Button } from '@/components/ui/button';

export function EntryLabel({ entry }: { entry: AboutYouEntry }) {
  return (
    <span className="flex items-start gap-2">
      {entry.pinned && (
        <Pin
          aria-label="Pinned"
          className="mt-1 size-3.5 shrink-0 text-muted-foreground"
          strokeWidth={1.75}
        />
      )}
      <span className="min-w-0 break-words">{entry.text}</span>
    </span>
  );
}

export function EntrySource({ entry, enabled }: { entry: AboutYouEntry; enabled: boolean }) {
  const { state, openChat } = useWorkspace();
  const bot = useEntryBot(entry);
  const chat = entry.chatId ? (state.chats.find((c) => c.id === entry.chatId) ?? null) : null;
  const source = sourceWords(entry, bot?.name ?? null);
  return (
    <>
      {chat && bot ? (
        <Button
          onClick={() => openChat(bot.id, chat.id)}
          variant="link"
          className="no-underline hover:underline font-normal"
        >
          {source}
        </Button>
      ) : (
        source
      )}
      <span className="hidden sm:inline">{' · '}</span>
      <span className="block whitespace-nowrap sm:inline">
        Seen by all your bots{enabled ? '' : ' (off)'}
      </span>
    </>
  );
}

export function EntryWhy({ id, entry }: { id: string; entry: AboutYouEntry }) {
  const bot = useEntryBot(entry);
  return (
    <div id={id} className="flex flex-col gap-1 text-muted-foreground">
      {whyWords(entry, bot?.name ?? null).map((line) => (
        <p key={line} className="break-words">
          {line}
        </p>
      ))}
    </div>
  );
}

function useEntryBot(entry: AboutYouEntry) {
  const { state } = useWorkspace();
  return entry.botId ? (state.bots.find((b) => b.id === entry.botId) ?? null) : null;
}
