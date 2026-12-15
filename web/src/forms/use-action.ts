import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '@/data';

export type FormActionState = { pending: string | null; error: string | null };
export type FormActionEvent =
  | { type: 'start'; key: string }
  | { type: 'fail'; message: string }
  | { type: 'finish' }
  | { type: 'setError'; message: string | null };

const IDLE_FORM_ACTION: FormActionState = { pending: null, error: null };

export function formActionReducer(state: FormActionState, event: FormActionEvent): FormActionState {
  switch (event.type) {
    case 'start':
      return state.pending === null ? { pending: event.key, error: null } : state;
    case 'fail':
      return state.pending === null ? state : { ...state, error: event.message };
    case 'finish':
      return state.pending === null ? state : { ...state, pending: null };
    case 'setError':
      return state.error === event.message ? state : { ...state, error: event.message };
  }
}

export function useAction() {
  const committed = useRef(IDLE_FORM_ACTION);
  const [view, setView] = useState(IDLE_FORM_ACTION);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const send = useCallback((event: FormActionEvent): boolean => {
    const next = formActionReducer(committed.current, event);
    if (next === committed.current) return false;
    committed.current = next;
    if (mounted.current) setView(next);
    return true;
  }, []);

  const run = useCallback(
    async (key: string, action: () => Promise<unknown>): Promise<boolean> => {
      if (!send({ type: 'start', key })) return false;
      try {
        await action();
        return true;
      } catch (problem) {
        send({ type: 'fail', message: errorMessage(problem) });
        return false;
      } finally {
        send({ type: 'finish' });
      }
    },
    [send],
  );

  const setError = useCallback(
    (message: string | null) => {
      send({ type: 'setError', message });
    },
    [send],
  );

  return { run, pending: view.pending, error: view.error, setError };
}
