import { useState } from 'react';
import { SmilePlus } from 'lucide-react';
import type { MessageTarget } from '../../../contracts/generated/api-types.generated.ts';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { IconTip } from '@/components';
import { useMessageInteraction } from './message-interaction-context';

const choices = [
  { emoji: '👍', name: 'Thumbs up' },
  { emoji: '❤️', name: 'Heart' },
  { emoji: '😂', name: 'Laugh' },
  { emoji: '😮', name: 'Surprise' },
  { emoji: '😢', name: 'Sad' },
  { emoji: '🙏', name: 'Thanks' },
];

export function MessageReactions({
  target,
  writable,
}: {
  target?: MessageTarget;
  writable: boolean;
}) {
  const interaction = useMessageInteraction(),
    [open, setOpen] = useState(false);
  const message = target && interaction?.message(target);
  if (!target || !interaction) return null;
  const mine = message?.reactions.find((reaction) => reaction.mine)?.emoji;
  return (
    <>
      {writable && (
        <Popover open={open} onOpenChange={setOpen}>
          <IconTip label="React">
            <PopoverTrigger
              render={
                <button
                  type="button"
                  aria-label="React"
                  disabled={(!message && !interaction.readFailed) || interaction.pending}
                  className="flex size-7 items-center justify-center rounded-md text-foreground/75 hover:bg-accent hover:text-foreground disabled:opacity-50 pointer-coarse:size-11"
                >
                  <SmilePlus
                    aria-hidden
                    className="size-3.5 pointer-coarse:size-5"
                    strokeWidth={1.85}
                  />
                </button>
              }
            />
          </IconTip>
          <PopoverContent
            side="top"
            align="start"
            sideOffset={4}
            className="flex w-auto flex-row gap-0 rounded-full p-1"
            aria-label="Choose a reaction"
          >
            {!message && interaction.readFailed ? (
              <p className="px-3 py-2 text-xs">
                Could not load reactions.{' '}
                <button type="button" className="underline" onClick={interaction.reload}>
                  Try again
                </button>
              </p>
            ) : (
              choices.map(({ emoji, name }) => (
                <button
                  key={emoji}
                  type="button"
                  aria-label={name}
                  aria-pressed={mine === emoji}
                  disabled={interaction.pending}
                  onClick={async () => {
                    if (await interaction.choose(target, mine === emoji ? null : emoji))
                      setOpen(false);
                  }}
                  className="flex size-11 items-center justify-center rounded-full text-2xl hover:bg-accent aria-pressed:bg-accent disabled:opacity-50"
                >
                  {emoji}
                </button>
              ))
            )}
          </PopoverContent>
        </Popover>
      )}
      {message?.reactions.map((reaction) => (
        <button
          key={reaction.emoji}
          type="button"
          aria-label={`${reaction.emoji}, ${reaction.count} ${reaction.count === 1 ? 'reaction' : 'reactions'}${reaction.mine ? ', including yours. Remove reaction' : ''}`}
          aria-pressed={reaction.mine}
          disabled={!writable || interaction.pending}
          onClick={() => {
            void interaction.choose(target, reaction.mine ? null : reaction.emoji);
          }}
          className="ml-1 flex min-h-9 min-w-11 items-center justify-center gap-1 rounded-full border border-border bg-card px-2 text-base aria-pressed:border-primary/50 disabled:opacity-75"
        >
          {reaction.emoji}
          {reaction.count > 1 && (
            <span className="text-xs text-muted-foreground">{reaction.count}</span>
          )}
        </button>
      ))}
    </>
  );
}
