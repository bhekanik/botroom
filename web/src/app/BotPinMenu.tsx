import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Ellipsis, Eraser, Pin, PinOff, ArrowRight } from 'lucide-react';
import { errorMessage, type Bot } from '@/data';
import { useLive } from '@/live';
import { useBotPin } from './bot-pins';
import { ownsBot } from '@/sharing';
import { ClearConversationDialog } from '@/panel';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useWorkspace } from '@/workspace-context';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { cn } from '@/lib';
import { FieldError } from '@/components/ui/field';

export function BotPinMenu({
  bot,
  pinned = bot.roster?.pinned,
  onOpenChange,
}: {
  bot: Bot;
  pinned?: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { state, openChat } = useWorkspace();
  const { offline } = useLive();
  const pin = useBotPin(bot);
  const [clearing, setClearing] = useState(false);
  const roster = bot.roster;
  const waiting = roster?.waiting;
  const mine = ownsBot(state, bot);
  const trigger = useRef<HTMLButtonElement>(null);
  const move = useRef<{ target: boolean; followMove: boolean } | null>(null);
  const failure = pin.failure;
  const failed = failure?.pinned;
  const revealMove = useCallback(() => {
    const button = trigger.current;
    const action = move.current;
    if (!button || !action) return;
    const focused = button === document.activeElement;
    if (failed === action.target) {
      if (pinned === action.target || (!focused && document.activeElement !== document.body))
        return;
      move.current = null;
    } else {
      if (!focused || !action.followMove || pinned !== action.target) return;
      action.followMove = false;
    }
    button.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [pinned, failed]);
  useLayoutEffect(revealMove, [revealMove]);
  useEffect(() => {
    if (!pin.pending || !move.current) return;
    const cancel = () => {
      move.current = null;
    };
    window.addEventListener('pointerdown', cancel, true);
    window.addEventListener('wheel', cancel, true);
    return () => {
      window.removeEventListener('pointerdown', cancel, true);
      window.removeEventListener('wheel', cancel, true);
    };
  }, [pin.pending]);
  if (!roster && !mine) return null;
  return (
    <>
      <DropdownMenu onOpenChange={onOpenChange}>
        <DropdownMenuTrigger
          ref={trigger}
          onFocus={revealMove}
          onBlur={() => {
            move.current = null;
          }}
          data-bot-menu
          aria-label={`More for ${bot.name}`}
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'icon-sm' }),
            'absolute top-1 right-1.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 data-open:opacity-100 aria-expanded:opacity-100',
          )}
        >
          <Ellipsis aria-hidden className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="home-menu min-w-44">
          {waiting && (
            <DropdownMenuItem
              onClick={() => openChat(bot.id, waiting.chatId, waiting.card ?? undefined)}
            >
              <ArrowRight aria-hidden />
              {waiting.label}
            </DropdownMenuItem>
          )}
          {roster && (
            <DropdownMenuItem
              disabled={offline || pin.pending}
              onClick={(event) => {
                move.current = { target: !roster.pinned, followMove: event.detail === 0 };
                pin.set(!roster.pinned);
              }}
            >
              {roster.pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />}
              {roster.pinned ? 'Unpin' : 'Pin to top'}
            </DropdownMenuItem>
          )}
          {mine && (
            <DropdownMenuItem disabled={offline} onClick={() => setClearing(true)}>
              <Eraser aria-hidden />
              Clear conversation…
            </DropdownMenuItem>
          )}
          {offline && (
            <p className="px-2 py-1 text-xs text-muted-foreground">
              {!mine
                ? 'Reconnect to save pins.'
                : roster
                  ? 'Reconnect to save pins or clear a conversation.'
                  : 'Reconnect to clear a conversation.'}
            </p>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {mine && <ClearConversationDialog bot={bot} open={clearing} onOpenChange={setClearing} />}
      {failure && (
        <FieldError className="pin-failure min-w-0 basis-full px-5 pb-2 wrap-anywhere text-xs">
          Couldn’t {failure.pinned ? 'pin' : 'unpin'} {bot.name}. {errorMessage(failure.error)}{' '}
          <Button
            tabIndex={0}
            variant="link"
            className="font-normal"
            disabled={offline}
            onClick={(event) => {
              const keyboard = event.detail === 0;
              if (keyboard) trigger.current?.focus({ preventScroll: true });
              move.current = { target: failure.pinned, followMove: keyboard };
              pin.retry();
            }}
          >
            Try again
          </Button>
        </FieldError>
      )}
    </>
  );
}
