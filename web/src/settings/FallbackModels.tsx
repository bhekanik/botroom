import { Link } from '@tanstack/react-router';
import { ArrowDown, ArrowUp, ChevronRight, X } from 'lucide-react';
import { useWorkspace } from '@/workspace-context';
import { useToast } from '@/components';
import {
  setModelFallback,
  undoModelFallback,
  PAY_PER_USE,
  fallbackState,
  modelValue,
  splitModelValue,
  undoFailure,
  type Fallback,
  type ModelRef,
} from '@/data';
import { ModelCombobox, modelEntries } from '@/models';
import { Help, InlineError, Row } from '@/forms';
import { useAction } from '@/forms';
import { SameModelRow } from './SameModelRoutes';

const ICON =
  'flex size-8 items-center justify-center rounded-[8px] text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-35';

export function useFallback(): Fallback | null {
  const { state } = useWorkspace();
  return fallbackState(state);
}

export function FallbackRows({ fallback }: { fallback: Fallback }) {
  const { state, refresh } = useWorkspace();
  const toast = useToast();
  const action = useAction();
  const chosen: ModelRef[] = fallback.models.map((m) => ({ provider: m.provider, model: m.model }));
  const taken = new Set(chosen.map((m) => modelValue(m.provider, m.model)));
  const entries = modelEntries(state.models, { exclude: taken });
  const addable = entries.filter((e) => !e.disabled);
  const full = chosen.length >= fallback.limit;

  const save = (next: ModelRef[], message: string) =>
    action.run('fallback', async () => {
      const result = await setModelFallback({ models: next, expectedRevision: fallback.revision });
      await refresh();
      const id = result.auditId;
      toast.show(
        message,
        typeof id === 'number'
          ? {
              label: 'Undo',
              run: () => {
                void undoModelFallback({ id, expectedRevision: id }).then(
                  () => refresh(),
                  (error) => {
                    toast.show(undoFailure(error));
                    void refresh();
                  },
                );
              },
            }
          : undefined,
      );
    });
  const move = (index: number, by: -1 | 1) => {
    const next = [...chosen];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    void save(next, 'Fallback order changed');
  };

  return (
    <>
      <Row
        label="If a model fails"
        help="Botroom tries these, in order, and the same model through your other providers if that is on."
      />
      {fallback.sameModel && <SameModelRow sameModel={fallback.sameModel} action={action} />}
      {fallback.models.length === 0 && (
        <Row
          label="Nothing to try next"
          help="A reply fails when its model does. Add models to try instead, in order."
        />
      )}
      {fallback.models.map((model, index) => (
        <Row
          key={modelValue(model.provider, model.model)}
          label={
            <span className="flex min-w-0 items-center gap-2">
              <span className="tabular w-4 shrink-0 text-muted-foreground">{index + 1}</span>
              <span className="truncate">{model.name}</span>
            </span>
          }
          help={
            <span className="block pl-6">
              {!model.available ? (
                <span className="text-destructive">
                  Not available to you right now; it’s skipped.
                </span>
              ) : model.payPerUse ? (
                `${PAY_PER_USE}, from your own key`
              ) : (
                'Your subscription'
              )}
            </span>
          }
        >
          <button
            type="button"
            className={ICON}
            aria-label={`Move ${model.name} up`}
            disabled={index === 0 || !!action.pending}
            onClick={() => move(index, -1)}
          >
            <ArrowUp className="size-4" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            className={ICON}
            aria-label={`Move ${model.name} down`}
            disabled={index === fallback.models.length - 1 || !!action.pending}
            onClick={() => move(index, 1)}
          >
            <ArrowDown className="size-4" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            className={ICON}
            aria-label={`Remove ${model.name}`}
            disabled={!!action.pending}
            onClick={() =>
              void save(
                chosen.filter((_, i) => i !== index),
                `${model.name} removed`,
              )
            }
          >
            <X className="size-4" strokeWidth={1.75} />
          </button>
        </Row>
      ))}
      <Row label={full ? `Up to ${fallback.limit} models` : 'Add a model'}>
        <ModelCombobox
          label="Add a fallback model"
          entries={entries}
          value={null}
          placeholder={full ? 'List is full' : addable.length ? 'Choose…' : 'No other models'}
          disabled={full || !addable.length || !!action.pending}
          onSelect={(value) =>
            void save(
              [...chosen, splitModelValue(value)],
              `${entries.find((e) => e.value === value)?.label ?? 'Model'} added`,
            )
          }
        />
      </Row>
      <InlineError message={action.error} className="px-4 pb-3" />
    </>
  );
}

export function FallbackHelp({ fallback }: { fallback: Fallback }) {
  const { state } = useWorkspace();
  return (
    <>
      <Help>
        When a reply fails because a model is out of credits, rate limited, unavailable or not in
        your plan, Botroom{' '}
        {fallback.sameModel?.enabled ? 'tries that model through your other providers, then ' : ''}
        tries the next model here, up to {fallback.maxAttempts} models per reply. Pay-per-use models
        spend from your own keys and stop at your monthly limit. Only your requests use this list.
      </Help>
      {state.doctorSettings && (
        <Help>
          Botroom’s doctor retries failed replies automatically.{' '}
          <Link
            to="/doctor"
            className="inline-flex items-center font-medium text-foreground underline-offset-4 hover:underline"
          >
            Open doctor
            <ChevronRight aria-hidden className="size-3.5" strokeWidth={1.75} />
          </Link>
        </Help>
      )}
    </>
  );
}
