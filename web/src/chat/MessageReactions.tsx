import { useState, type ReactNode } from 'react';
import { AnimatePresence, domAnimation, LazyMotion, useIsPresent } from 'motion/react';
import * as m from 'motion/react-m';
import { prefersReducedMotion } from '@/decision-cards';
import { SmilePlus } from 'lucide-react';
import type { MessageTarget } from '../../../contracts/generated/api-types.generated.ts';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { IconTip } from '@/components';
import { useMessageInteraction } from './message-interaction-context';
import { Button } from '@/components/ui/button';

const choices = [
  { emoji: '👍', name: 'Thumbs up' },
  { emoji: '❤️', name: 'Heart' },
  { emoji: '😂', name: 'Laugh' },
  { emoji: '😮', name: 'Surprise' },
  { emoji: '😢', name: 'Sad' },
  { emoji: '🙏', name: 'Thanks' },
];

function Reaction({ children }: { children: ReactNode }) {
  const present = useIsPresent();
  const reduced = prefersReducedMotion();
  const hidden = reduced ? { opacity: 0 } : { opacity: 0, x: -6, scale: 0.88 };
  return (
    <LazyMotion features={domAnimation}>
      <m.div
        inert={!present}
        className="inline-flex origin-left"
        initial={hidden}
        animate={{ opacity: 1, x: 0, scale: 1 }}
        exit={hidden}
        transition={{ duration: reduced ? 0.08 : present ? 0.16 : 0.12, ease: [0.2, 0.8, 0.2, 1] }}
      >
        {children}
      </m.div>
    </LazyMotion>
  );
}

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
  const loading = !message && !interaction.readFailed;
  const mine = message?.reactions.find((reaction) => reaction.mine)?.emoji;
  return (
    <>
      {writable && (
        <Popover open={open} onOpenChange={setOpen}>
          <IconTip label={loading ? 'Loading reactions' : 'React'}>
            <PopoverTrigger
              render={
                <Button
                  aria-label="React"
                  disabled={loading || interaction.pending}
                  focusableWhenDisabled
                  aria-busy={loading || interaction.saving(target) || undefined}
                  variant="ghost"
                  size="icon-sm"
                  className="text-foreground/75 pointer-coarse:size-11"
                >
                  <SmilePlus
                    aria-hidden
                    className="size-3.5 pointer-coarse:size-5"
                    strokeWidth={1.85}
                  />
                </Button>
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
                <Button variant="link" className="font-normal" onClick={interaction.reload}>
                  Try again
                </Button>
              </p>
            ) : (
              choices.map(({ emoji, name }) => (
                <Button
                  key={emoji}
                  aria-label={name}
                  aria-pressed={mine === emoji}
                  disabled={interaction.pending}
                  onClick={() => {
                    setOpen(false);
                    void interaction.choose(target, mine === emoji ? null : emoji);
                  }}
                  variant="ghost"
                  size="icon-lg"
                  className="size-11 rounded-full text-2xl"
                >
                  {emoji}
                </Button>
              ))
            )}
          </PopoverContent>
        </Popover>
      )}
      {message && (
        <AnimatePresence initial={false}>
          {message.reactions.map((reaction) => (
            <Reaction key={reaction.emoji}>
              <Button
                aria-label={`${reaction.emoji}, ${reaction.count} ${reaction.count === 1 ? 'reaction' : 'reactions'}${reaction.mine ? ', including yours. Remove reaction' : ''}`}
                aria-pressed={reaction.mine}
                disabled={!writable || interaction.pending}
                onClick={() => {
                  void interaction.choose(target, reaction.mine ? null : reaction.emoji);
                }}
                variant="outline"
                className="ml-1 h-auto min-h-9 min-w-11 gap-1 pointer-coarse:min-h-11 rounded-full border-border bg-card px-2 text-base font-normal aria-pressed:border-primary/50 aria-pressed:bg-card disabled:opacity-75"
              >
                {reaction.emoji}
                {reaction.count > 1 && (
                  <span className="text-xs text-muted-foreground">{reaction.count}</span>
                )}
              </Button>
            </Reaction>
          ))}
        </AnimatePresence>
      )}
    </>
  );
}
