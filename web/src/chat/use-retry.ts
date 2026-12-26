import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  errorMessage,
  undoPreference,
  newActionId,
  sendRetry,
  type RetryModel,
  type RetryRequest,
  type RetryScope,
  type RetryTarget,
} from '@/data';
import { useToast } from '@/components';
import {
  beginOnceAttempt,
  idleAttempt,
  reduceOnceAttempt,
  type OnceAttempt,
} from './use-once-action';

type Chosen = { model?: RetryModel; scope?: RetryScope };
const signatureOf = (chosen: Chosen) =>
  JSON.stringify([chosen.model?.provider ?? null, chosen.model?.id ?? null, chosen.scope ?? null]);

export function useRetry(
  target: RetryTarget,
  {
    botId,
    chatId,
    refresh,
    modelName,
  }: {
    botId: string;
    chatId: string;
    refresh: () => Promise<void>;
    modelName: (model: RetryModel) => string;
  },
) {
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState('');
  const attempt = useRef<OnceAttempt>(idleAttempt);
  const mounted = useRef(true);
  const advance = (event: 'discard' | 'release') => {
    attempt.current = reduceOnceAttempt(attempt.current, event).attempt;
  };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(
    async (chosen: Chosen = {}) => {
      const begun = beginOnceAttempt(attempt.current, signatureOf(chosen), newActionId());
      if (begun.disposition === 'ignored') return;
      attempt.current = begun.attempt;
      const { actionId } = begun;
      setPending(true);
      setProblem('');
      try {
        const request: RetryRequest = { target, actionId };
        if (chosen.model) request.model = chosen.model;
        if (chosen.scope) request.scope = chosen.scope;
        const result = await sendRetry(request);
        advance('discard');
        await refresh();
        const kept = result.chatModel;
        if (kept?.auditId !== undefined && chosen.model) {
          const id = kept.auditId;
          toast.show(`Using ${modelName(chosen.model)} for the rest of this chat`, {
            label: 'Undo',
            run: () => {
              void undoPreference({ botId, chatId, id, expectedRevision: kept.revision ?? id })
                .then(() => refresh())
                .catch(() =>
                  toast.show('Couldn’t undo that. Change it from + → Model for this chat.'),
                );
            },
          });
        } else if (kept?.error) {
          const ran = chosen.model ? modelName(chosen.model) : 'that model';
          toast.show(
            `Ran on ${ran} for this reply only. This chat keeps its current model, so the next reply uses that. Change it from + → Model for this chat.`,
          );
        }
      } catch (error) {
        if (error instanceof ApiError && error.outcome === 'not_accepted') advance('discard');
        if (mounted.current) setProblem(`Couldn’t retry. ${errorMessage(error)}`);
        await refresh().catch(() => {});
      } finally {
        advance('release');
        if (mounted.current) setPending(false);
      }
    },
    [target, botId, chatId, refresh, modelName, toast],
  );

  return { run, pending, problem };
}
