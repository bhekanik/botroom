import { useId, useMemo, useState } from 'react';
import { Check, ChevronDown, RotateCcw } from 'lucide-react';
import { ReasonStepNote } from '@/forms';
import { useWorkspace } from '@/workspace-context';
import { useSettingsNavigation } from '@/routes';
import { fallbackState, splitModelValue, ONLY_LATEST, type Chat, type RetryTarget } from '@/data';
import { ModelCombobox, retryEntries, type ModelEntry } from '@/models';
import { reasonStep } from '../../../contracts/display/failure-reasons.ts';
import { useRetry } from './use-retry';

type Props = {
  target: RetryTarget;
  chatId: string;
  botId: string;
  latest: boolean;
  canRetry: boolean;
  failedModels: { provider: string; id: string }[];
  kind: string | undefined;
  keepable: boolean;
  onDone: () => Promise<void>;
};

export function FailureActions({
  target,
  chatId,
  botId,
  latest,
  canRetry,
  failedModels,
  kind,
  keepable,
  onDone,
}: Props) {
  const { state } = useWorkspace();
  const nameOf = useMemo(
    () => (ref: { provider: string; id: string }) =>
      state.models.find((m) => m.provider === ref.provider && m.id === ref.id)?.name ?? ref.id,
    [state.models],
  );
  const { run, pending, problem } = useRetry(target, {
    botId,
    chatId,
    refresh: onDone,
    modelName: nameOf,
  });
  const [keep, setKeep] = useState(false);
  const noteId = useId();
  const entries = useMemo(
    () => retryEntries(state.models, failedModels, fallbackState(state)),
    [state, failedModels],
  );
  const enabled = latest && canRetry;
  const help = latest ? reasonStep(kind, failedModels[0]?.provider) : null;
  const reason = !latest
    ? ONLY_LATEST
    : !canRetry
      ? 'Only the person who sent this can retry it'
      : null;

  return (
    <div className="mt-2 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-failure-action="retry"
          disabled={!enabled || pending}
          aria-describedby={reason ? noteId : undefined}
          onClick={() => void run()}
          className="flex h-8 items-center gap-1.5 rounded-[8px] border border-input px-3 text-sm font-medium text-foreground transition-colors duration-[120ms] hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
        >
          <RotateCcw aria-hidden className="size-3.5" strokeWidth={1.75} />
          {pending ? 'Retrying…' : 'Retry'}
        </button>
        {latest && (
          <RetryModelSelect
            entries={entries}
            disabled={!enabled || pending}
            run={run}
            keep={keep}
            keepable={keepable}
            toggleKeep={() => setKeep((value) => !value)}
          />
        )}
      </div>
      {reason && (
        <p id={noteId} className="text-xs text-muted-foreground">
          {reason}
        </p>
      )}
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
      {help && <ReasonStepNote step={help} />}
    </div>
  );
}

function RetryModelSelect({
  entries,
  disabled,
  run,
  keep,
  keepable,
  toggleKeep,
}: {
  entries: ModelEntry[];
  disabled: boolean;
  run: ReturnType<typeof useRetry>['run'];
  keep: boolean;
  keepable: boolean;
  toggleKeep: () => void;
}) {
  const settings = useSettingsNavigation();
  return (
    <ModelCombobox
      label="Try another model"
      entries={entries}
      value={null}
      disabled={disabled}
      side="bottom"
      align="start"
      onSelect={(value) => {
        const { provider, model } = splitModelValue(value);
        void run({
          model: { provider, id: model },
          scope: keepable && keep ? 'chat' : 'once',
        });
      }}
      triggerClassName="max-w-none rounded-[8px] border border-input px-3 font-medium text-foreground hover:bg-accent"
      triggerContent={
        <>
          Try another model
          <ChevronDown aria-hidden className="size-3.5" strokeWidth={1.75} />
        </>
      }
      note={
        entries.length === 0 ? (
          <>
            No other model can run right now.{' '}
            <button
              type="button"
              onClick={() => settings.open('models')}
              className="underline underline-offset-2 hover:text-foreground"
            >
              Add one in Settings → Models
            </button>
            .
          </>
        ) : (
          'Run this reply on…'
        )
      }
      footer={
        keepable ? (
          <button
            type="button"
            role="checkbox"
            aria-checked={keep}
            onClick={toggleKeep}
            className="flex items-center gap-2 border-t border-border px-3 py-2 text-left text-sm hover:bg-accent"
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span>Use it for the rest of this chat</span>
              <span className="text-xs text-muted-foreground">
                {keep ? 'Changes this chat’s model. You can undo it.' : 'Just this reply'}
              </span>
            </span>
            {keep && <Check aria-hidden className="size-4" strokeWidth={1.75} />}
          </button>
        ) : undefined
      }
    />
  );
}

export function NoRetryNote({ chat }: { chat: Chat }) {
  const { state, openChat } = useWorkspace();
  if (chat.parentId) {
    const parent = state.chats.find((c) => c.id === chat.parentId);
    const parentBot = parent ? state.bots.find((b) => b.id === parent.botId) : undefined;
    return (
      <div className="mt-2 flex flex-col items-start gap-2">
        <p className="text-sm text-muted-foreground">
          {parentBot
            ? `This reply is a hand-off from ${parentBot.name}’s chat, so you can’t retry it from here.`
            : 'This reply is a hand-off from another bot’s chat, so you can’t retry it from here.'}
        </p>
        {parent && parentBot && (
          <button
            type="button"
            onClick={() => openChat(parentBot.id, parent.id)}
            className="flex h-8 items-center rounded-[8px] border border-input px-3 text-sm font-medium text-foreground transition-colors duration-[120ms] hover:bg-accent"
          >
            Open {parentBot.name}’s chat
          </button>
        )}
      </div>
    );
  }
  const writable = chat.access?.canSend !== false;
  return (
    <p className="mt-2 text-sm text-muted-foreground">
      You can’t retry this reply from here, because a schedule or reminder started it, not a message
      you sent.{writable ? ' Write a new message below to carry on.' : ''}
    </p>
  );
}
