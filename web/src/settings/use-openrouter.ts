import { useQuery, useQueryClient } from '@tanstack/react-query';
import { openRouterKey, type OpenRouterSettings } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { useAction } from '@/forms';
import { openRouterQuery } from './settings-queries';

export type OpenRouterApply = (send: () => Promise<OpenRouterSettings>) => Promise<void>;
export type OpenRouterAction = ReturnType<typeof useAction>;

export function useOpenRouter() {
  const { refresh } = useWorkspace();
  const client = useQueryClient();
  const query = useQuery(openRouterQuery);
  const action = useAction();
  const apply: OpenRouterApply = async (send) => {
    const next = await send();
    client.setQueryData(openRouterKey, next);
    await refresh();
  };
  const reload = async () => {
    await query.refetch();
    await refresh();
  };
  return { data: query.data, query, action, apply, reload };
}
