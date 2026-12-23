import { ArrowUp } from 'lucide-react';
import { Face } from '@/workspace-context';
import type { NewGroupState } from './use-new-group';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { FieldError } from '@/components/ui/field';
import { Item } from '@/components/ui/item';

export function NewGroupFirstMessage({
  chosenBots,
  botName,
  to,
  text,
  setText,
  busy,
  problem,
  ready,
  create,
}: NewGroupState) {
  return (
    <div className="mx-auto w-full max-w-[760px] px-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-4">
      {problem && <FieldError className="mb-2 px-2">{problem}</FieldError>}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
        className="rounded-[20px] border border-border bg-card focus-within:ring-2 focus-within:ring-foreground/20"
      >
        <Item className="min-h-10 gap-2 px-3 pt-2.5 pb-0">
          <span className="text-sm text-muted-foreground">To</span>
          {to.length ? (
            <span className="flex h-7 items-center gap-1.5 rounded-full bg-accent pr-2.5 pl-1 text-sm">
              <Face botId={to[0]!} size={20} decorative />
              <span className="font-medium">{botName(to[0]!)}</span>
            </span>
          ) : (
            <span className="text-sm text-muted-foreground">
              {chosenBots.length ? 'People only · type @ to ask a bot' : 'Choose a bot above'}
            </span>
          )}
        </Item>
        <Label htmlFor="new-group-message" className="sr-only">
          First message
        </Label>
        <Textarea
          id="new-group-message"
          rows={1}
          value={text}
          onChange={(event) => setText(event.target.value)}
          disabled={busy}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void create();
            }
          }}
          placeholder={
            ready ? 'Message the group to start it' : 'Choose at least one person and one bot'
          }
          className="max-h-[30vh] min-h-[44px] rounded-none border-0 bg-transparent px-4 pt-2 pb-1 text-[15px] leading-6 focus-visible:ring-0"
        />
        <div className="flex h-12 items-center px-2 pb-1">
          <span className="flex-1" />
          <Button
            type="submit"
            aria-label="Start the group"
            disabled={!ready || !text.trim() || busy}
            size="icon-lg"
            className="rounded-full"
          >
            <ArrowUp className="size-[18px]" strokeWidth={2} />
          </Button>
        </div>
      </form>
      <p className="mt-2 px-2 text-center text-xs text-muted-foreground">
        Your first message creates the group.
      </p>
    </div>
  );
}
