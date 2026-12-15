import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { applyReceipt } from '@/chat/receipt-patch';
import type { WorkspaceState } from '@/data';

const state = (unread: number[]) =>
  ({
    bots: [],
    chats: [],
    attention: {
      context: 'a',
      chats: [],
      items: [],
      received: [],
      unread: unread.map((id) => ({ id })),
    },
  }) as unknown as WorkspaceState;

test('a receipt patches the chat it read, and every other cached view reads once when next shown', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const reads: string[] = [];
  client.setQueryData(['state', 'read'], state([7]));
  client.setQueryData(['state', 'other'], state([]));
  const open = new QueryObserver(client, {
    queryKey: ['state', 'read'],
    queryFn: () => (reads.push('read'), state([])),
  }).subscribe(() => {});

  applyReceipt(client, 'read', [7]);
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(client.getQueryData<WorkspaceState>(['state', 'read'])?.attention?.unread).toEqual([]);
  expect(client.getQueryState(['state', 'read'])?.isInvalidated).toBe(false);
  expect(client.getQueryState(['state', 'other'])?.isInvalidated).toBe(true);
  expect(reads).toEqual([]);
  open();
});
