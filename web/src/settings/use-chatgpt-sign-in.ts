import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  cancelSubscription,
  refreshSubscription,
  respondSubscription,
  signOutSubscription,
  startSubscription,
} from '@/data';
import { useWorkspace } from '@/workspace-context';
import { useAction } from '@/forms';
import { subscriptionKey, type SubscriptionFlow } from './subscription-data';
import { subscriptionQuery } from './settings-queries';

export function useChatGPTSignIn() {
  const { refresh } = useWorkspace();
  const client = useQueryClient();
  const query = useQuery({
    ...subscriptionQuery,
    refetchInterval: (q) => (q.state.data?.flow?.status === 'pending' ? 3_000 : false),
  });
  const action = useAction();
  const [callback, setCallback] = useState('');
  const data = query.data;
  const flow = data?.flow ?? null;
  const pending = flow?.status === 'pending';

  const promptId = flow?.prompt?.id ?? null;
  const lastPrompt = useRef(promptId);
  useEffect(() => {
    if (lastPrompt.current !== promptId) {
      lastPrompt.current = promptId;
      setCallback('');
    }
  }, [promptId]);
  const lastStatus = useRef(flow?.status);
  useEffect(() => {
    const before = lastStatus.current;
    lastStatus.current = flow?.status;
    if (flow?.status === 'completed' && before !== undefined && before !== 'completed')
      void refresh();
  }, [flow?.status, refresh]);

  const reload = () => client.invalidateQueries({ queryKey: subscriptionKey });
  const start = () =>
    action.run('start', async () => {
      await startSubscription();
      await reload();
    });
  const cancel = (id: string) =>
    action.run('cancel', async () => {
      await cancelSubscription(id);
      setCallback('');
      await reload();
    });
  const signOut = () =>
    action.run('sign-out', async () => {
      await signOutSubscription();
      await refresh();
      await reload();
    });
  const refreshModels = () =>
    action.run('refresh', async () => {
      await refreshSubscription();
      await refresh();
      await reload();
    });
  const respond = (event: FormEvent, current: SubscriptionFlow) => {
    event.preventDefault();
    const value = callback;
    setCallback('');
    if (!current.prompt) return;
    const { id } = current,
      body = { promptId: current.prompt.id, value };
    void action.run('respond', async () => {
      await respondSubscription(id, body);
      await reload();
    });
  };

  return {
    query,
    data,
    flow,
    pending,
    action,
    callback,
    setCallback,
    start,
    cancel,
    signOut,
    refreshModels,
    respond,
  };
}

export type ChatGPTSignIn = ReturnType<typeof useChatGPTSignIn>;
