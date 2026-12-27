import type { Query, QueryClient } from '@tanstack/react-query';
import type { WorkspaceState } from './schema';

export const stateKey = (chatId: string | null) => ['state', chatId] as const;

export function patchState(
  client: QueryClient,
  query: Query,
  patch: (state: WorkspaceState) => WorkspaceState,
): void {
  const state = query.state.data as WorkspaceState | undefined;
  if (!state) return;
  if (query.state.isInvalidated) query.setState({ data: patch(state) });
  else client.setQueryData(query.queryKey, patch(state));
}
