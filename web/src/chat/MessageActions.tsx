import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { Ellipsis, RotateCcw } from 'lucide-react';
import { cn } from '@/lib';
import { useWorkspace } from '@/workspace-context';
import { splitModelValue } from '@/data';
import { ModelCombobox } from '@/models';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ReadAloudButton, usePlayerState } from '@/voice';
import { CopyIcon } from './CopySourceButton';
import { useCopyFeedback } from './use-copy-feedback';
import { MessageReactions } from './MessageReactions';

import {
  useActionItems,
  type Item,
  type Target,
  type MessageActionsApi,
} from './message-action-items';
import { Button } from '@/components/ui/button';

export type { MessageActionsApi, OwnTarget, ReplyTarget } from './message-action-items';

function MessageIconAction({ item, copied }: { item: Item; copied?: boolean }) {
  const Icon = item.icon;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-label={item.aria ?? item.label}
            aria-busy={item.busy || undefined}
            data-message-action={item.id}
            onClick={item.busy ? undefined : item.run}
            variant="ghost"
            size="icon-sm"
            className="text-foreground/75 aria-busy:opacity-60 pointer-coarse:size-11"
          >
            {item.id === 'copy' ? (
              <CopyIcon copied={!!copied} className="size-3.5 pointer-coarse:size-5" />
            ) : (
              <Icon aria-hidden className="size-3.5 pointer-coarse:size-5" strokeWidth={1.85} />
            )}
          </Button>
        }
      />
      <TooltipContent>{item.id === 'copy' && copied ? 'Copied' : item.label}</TooltipContent>
    </Tooltip>
  );
}

function useIsReadingMessage(speechId: string | null): boolean {
  const playback = usePlayerState();
  return (
    speechId !== null &&
    playback.id === speechId &&
    playback.status !== 'idle' &&
    playback.chrome !== 'none'
  );
}

function RegenerateModelPicker({
  entries,
  open,
  onOpenChange,
  onRegenerate,
}: {
  entries: NonNullable<MessageActionsApi['entries']>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRegenerate: NonNullable<MessageActionsApi['regenerate']>;
}) {
  return (
    <ModelCombobox
      label="Regenerate with another model"
      entries={entries}
      value={null}
      open={open}
      onOpenChange={onOpenChange}
      anchorOnly
      align="start"
      side="bottom"
      triggerClassName="size-0 min-w-0 overflow-hidden border-0 p-0"
      triggerContent={null}
      note="Regenerate this reply on…"
      onSelect={(value) => {
        const { provider, model } = splitModelValue(value);
        void onRegenerate({ provider, id: model });
      }}
    />
  );
}

function useMessageActionsState(
  target: Target,
  api: MessageActionsApi,
  align: 'start' | 'end' | undefined,
) {
  const { narrow } = useWorkspace();
  const { copied, onCopy } = useCopyFeedback(target.text, api.copy);
  const items = useActionItems(target, api, copied, () => void onCopy()).filter(
    (item) => !item.hidden,
  );
  const primary = items.filter((item) => item.primary);
  const more = items.filter((item) => !item.primary && item.id !== 'listen');
  const bot = target.role === 'bot' ? target : null;
  const readingThis = useIsReadingMessage(bot?.speechId ?? null);
  const entries = api.entries ?? [];
  return {
    narrow,
    copied,
    items,
    firstPrimary: primary.slice(0, 1),
    replyPrimary: primary.filter((item) => item.id === 'reply'),
    restPrimary: primary.slice(1).filter((item) => item.id !== 'reply'),
    more,
    bot,
    end: (align ?? (target.role === 'user' ? 'end' : 'start')) === 'end',
    hidden: !target.latest && !narrow && !readingThis && !copied,
    entries,
    withModel: canPickModel(bot, api, entries.length),
  };
}

export function MessageActions({
  target,
  api,
  sheet,
  setSheet,
  trailing,
  align,
}: {
  target: Target;
  api: MessageActionsApi;
  sheet: boolean;
  setSheet: (open: boolean) => void;
  trailing?: ReactNode;
  align?: 'start' | 'end';
}) {
  const s = useMessageActionsState(target, api, align);
  const [picking, setPicking] = useState(false);

  return (
    <div
      role="group"
      aria-label="Actions on this message"
      data-message-actions
      data-latest={target.latest || undefined}
      className={cn(
        'mt-1 flex w-full max-w-full flex-col items-start transition-opacity duration-[120ms]',
        s.end && 'items-end',
        s.hidden && 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100',
      )}
    >
      <div
        className={cn(
          '-ml-2 flex max-w-[calc(100%+0.5rem)] shrink-0 flex-wrap items-center gap-0 [&>button]:shrink-0',
          s.end && '-mr-2 ml-0 justify-end',
        )}
      >
        {s.firstPrimary.map((item) => (
          <MessageIconAction key={item.id} item={item} copied={s.copied} />
        ))}
        {s.bot && (
          <ReadAloudButton
            messageId={s.bot.speechId}
            botName={s.bot.botName}
            markdown={s.bot.text}
            className="size-7 text-foreground/75 [&_svg]:size-3.5 pointer-coarse:[&_svg]:size-5 pointer-coarse:size-11"
          />
        )}
        {s.replyPrimary.map((item) => (
          <MessageIconAction key={item.id} item={item} />
        ))}
        {s.bot && (
          <MessageReactions target={target.messageTarget} writable={api.canWrite && !api.inGroup} />
        )}
        {s.restPrimary.map((item) => (
          <MessageIconAction key={item.id} item={item} />
        ))}
        <MoreActions
          narrow={s.narrow}
          sheet={sheet}
          setSheet={setSheet}
          items={s.items}
          more={s.more}
          withModel={s.withModel}
          onPickModel={() => setPicking(true)}
          target={target}
        />
        {s.withModel && api.regenerate && (
          <RegenerateModelPicker
            entries={s.entries}
            open={picking}
            onOpenChange={setPicking}
            onRegenerate={api.regenerate}
          />
        )}
      </div>
      <span className="sr-only" role="status">
        {s.copied && 'Copied'}
      </span>
      {trailing && <div className="flex min-h-4 items-center whitespace-nowrap">{trailing}</div>}
    </div>
  );
}

function canPickModel(
  bot: Extract<Target, { role: 'bot' }> | null,
  api: MessageActionsApi,
  count: number,
) {
  return !!bot?.canRegenerate && api.canWrite && !!api.regenerate && count > 0;
}

function MoreActions({
  narrow,
  sheet,
  setSheet,
  items,
  more,
  withModel,
  onPickModel,
  target,
}: {
  narrow: boolean;
  sheet: boolean;
  setSheet: (open: boolean) => void;
  items: Item[];
  more: Item[];
  withModel: boolean;
  onPickModel: () => void;
  target: Target;
}) {
  const returnFocus = useRef<HTMLElement | null>(null);
  if (!more.length) return null;
  return narrow ? (
    <>
      <Button
        aria-haspopup="dialog"
        aria-expanded={sheet}
        aria-label="More actions"
        variant="ghost"
        size="icon-sm"
        className="text-foreground/75 aria-busy:opacity-60 pointer-coarse:size-11"
        onClick={(event) => {
          returnFocus.current = event.currentTarget;
          setSheet(true);
        }}
      >
        <Ellipsis aria-hidden className="size-3.5 pointer-coarse:size-4" strokeWidth={1.75} />
      </Button>
      <ActionSheet
        returnFocus={returnFocus}
        open={sheet}
        onOpenChange={setSheet}
        items={items}
        {...(withModel ? { onPickModel } : {})}
        target={target}
      />
    </>
  ) : (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={
                <Button
                  aria-label="More actions"
                  variant="ghost"
                  size="icon-sm"
                  className={cn(
                    'text-foreground/75 aria-busy:opacity-60 pointer-coarse:size-11',
                    'aria-expanded:bg-accent aria-expanded:text-foreground',
                  )}
                >
                  <Ellipsis
                    aria-hidden
                    className="size-3.5 pointer-coarse:size-4"
                    strokeWidth={1.75}
                  />
                </Button>
              }
            />
          }
        />
        <TooltipContent>More actions</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="start" side="bottom" sideOffset={4} className="w-64">
        {more.map((item) => (
          <DropdownMenuItem key={item.id} onClick={item.run} disabled={item.busy ?? false}>
            <item.icon aria-hidden className="size-4" strokeWidth={1.75} />
            {item.label}
          </DropdownMenuItem>
        ))}
        {withModel && (
          <DropdownMenuItem onClick={onPickModel}>
            <RotateCcw aria-hidden className="size-4" strokeWidth={1.75} />
            Regenerate with another model…
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ActionSheet({
  returnFocus,
  open,
  onOpenChange,
  items,
  onPickModel,
  target,
}: {
  returnFocus: RefObject<HTMLElement | null>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: Item[];
  onPickModel?: (() => void) | undefined;
  target: Target;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        finalFocus={() => returnFocus.current}
        side="bottom"
        className="max-h-[85dvh] gap-0 rounded-t-[18px] bg-background p-0"
      >
        <div className="flex flex-col gap-0.5 px-5 pt-5 pb-2 pr-12">
          <SheetTitle className="text-lg font-semibold">
            {target.role === 'bot' ? 'Reply actions' : 'Message actions'}
          </SheetTitle>
          <SheetDescription className="sr-only">Actions for this message</SheetDescription>
        </div>
        <div className="scroll-quiet flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-[max(12px,env(safe-area-inset-bottom))]">
          {items.map((item) => (
            <Button
              key={item.id}
              variant="row"
              className="h-12 rounded-lg px-3 text-base hover:bg-accent active:bg-accent"
              disabled={item.busy ?? false}
              onClick={() => {
                if (item.id === 'reply')
                  returnFocus.current =
                    document.querySelector<HTMLElement>('#composer-message, #group-composer') ??
                    returnFocus.current;
                onOpenChange(false);
                item.run();
              }}
            >
              <item.icon aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.75} />
              {item.label}
            </Button>
          ))}
          {onPickModel && (
            <Button
              variant="row"
              className="h-12 rounded-lg px-3 text-base hover:bg-accent active:bg-accent"
              onClick={() => {
                onOpenChange(false);
                onPickModel();
              }}
            >
              <RotateCcw aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.75} />
              Regenerate with another model…
            </Button>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
