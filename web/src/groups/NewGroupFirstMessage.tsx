import { ArrowUp } from 'lucide-react';
import { Face } from '@/workspace-context';
import type { NewGroupState } from './use-new-group';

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
      {problem && (
        <p role="alert" className="mb-2 px-2 text-sm text-destructive">
          {problem}
        </p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
        className="rounded-[20px] border border-border bg-card focus-within:ring-2 focus-within:ring-foreground/20"
      >
        <div className="flex min-h-10 items-center gap-2 px-3 pt-2.5">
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
        </div>
        <label htmlFor="new-group-message" className="sr-only">
          First message
        </label>
        <textarea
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
          className="block max-h-[30vh] min-h-[44px] w-full resize-none bg-transparent px-4 pt-2 pb-1 text-body text-foreground outline-none placeholder:text-muted-foreground"
        />
        <div className="flex h-12 items-center px-2 pb-1">
          <span className="flex-1" />
          <button
            type="submit"
            aria-label="Start the group"
            disabled={!ready || !text.trim() || busy}
            className="flex size-9 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity duration-[120ms] disabled:opacity-40"
          >
            <ArrowUp className="size-[18px]" strokeWidth={2} />
          </button>
        </div>
      </form>
      <p className="mt-2 px-2 text-center text-xs text-muted-foreground">
        Your first message creates the group.
      </p>
    </div>
  );
}
