import { useId, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, RotateCcw } from 'lucide-react';
import { ReasonStepLinks } from '@/forms';
import { useWorkspace } from '@/workspace-context';
import { useSettingsNavigation } from '@/routes';
import { fallbackState, splitModelValue, type Chat, type RetryTarget } from '@/data';
import { ModelCombobox, retryEntries, type ModelEntry } from '@/models';
import { reasonStep, retryClassOf } from '../../../contracts/display/failure-reasons.ts';
import { useRetry } from './use-retry';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { FieldError } from '@/components/ui/field';

type Props = {
  target: RetryTarget;
  chatId: string;
  botId: string;
  latest: boolean;
  canRetry: boolean;
  failedModels: { provider: string; id: string }[];
  kind: string | undefined;
  keepable: boolean;
  startedWork?: boolean;
  scheduled?: ReactNode;
  onDone: () => Promise<void>;
};

export const STARTED_WORK_NOTE =
  'It had already started on this. If you retry, it’s told to check what’s done first.';
const NOT_YOURS = 'Only the person who sent this can retry it';
const FIX_FIRST: ReadonlySet<string> = new Set(['auth', 'quota', 'config']);

export function FailureActions({
  target,
  chatId,
  botId,
  latest,
  canRetry,
  failedModels,
  kind,
  keepable,
  startedWork = false,
  scheduled = null,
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
  if (!latest) return null;
  const help = scheduled ? null : reasonStep(kind, failedModels[0]?.provider);
  const retryClass = retryClassOf(kind);
  const retry = (
    <Button
      key="retry"
      data-failure-action="retry"
      disabled={!canRetry || pending}
      aria-describedby={canRetry ? undefined : noteId}
      onClick={() => void run()}
      variant="outline"
    >
      <RotateCcw aria-hidden className="size-3.5" strokeWidth={1.75} />
      {pending ? 'Retrying…' : scheduled ? 'Retry now' : 'Retry'}
    </Button>
  );
  const another = (
    <RetryModelSelect
      key="another"
      entries={entries}
      disabled={!canRetry || pending}
      run={run}
      keep={keep}
      keepable={keepable}
      toggleKeep={() => setKeep((value) => !value)}
    />
  );

  return (
    <div className="mt-1 flex flex-col gap-2">
      {scheduled}
      {help && <p className="text-sm text-muted-foreground">{help.text}</p>}
      {startedWork && <p className="text-sm text-muted-foreground">{STARTED_WORK_NOTE}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {FIX_FIRST.has(retryClass) && entries.length > 0 ? [another, retry] : [retry, another]}
      </div>
      {!canRetry && (
        <p id={noteId} className="text-xs text-muted-foreground">
          {NOT_YOURS}
        </p>
      )}
      {problem && <FieldError>{problem}</FieldError>}
      {help && <ReasonStepLinks step={help} />}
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
            <Button onClick={() => settings.open('models')} variant="link" className="font-normal">
              Add one in Settings → Models
            </Button>
            .
          </>
        ) : (
          'Run this reply on…'
        )
      }
      footer={
        keepable ? (
          <Label className="border-t border-border px-3 py-2 font-normal hover:bg-accent">
            <span className="flex min-w-0 flex-1 flex-col">
              <span>Use it for the rest of this chat</span>
              <span className="text-xs text-muted-foreground">
                {keep ? 'Changes this chat’s model. You can undo it.' : 'Just this reply'}
              </span>
            </span>
            <Checkbox checked={keep} onCheckedChange={toggleKeep} />
          </Label>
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
          <Button onClick={() => openChat(parentBot.id, parent.id)} variant="outline">
            Open {parentBot.name}’s chat
          </Button>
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
