import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { refreshState, useWorkspaceState } from '@/live/state';
import { CHAT, snapshot, stubFetch } from '../workspace/harness';

afterEach(() => {
  vi.unstubAllGlobals();
});

function Titles({ chatId }: { chatId: string }) {
  const { data } = useWorkspaceState(chatId);
  return (
    <ul>
      {data?.chats.map((chat) => (
        <li key={chat.id}>{chat.title}</li>
      ))}
    </ul>
  );
}

test('a write that lands after the person moved to another chat updates the chat now on screen', async () => {
  let settled = false;
  const other = { ...CHAT, id: 'other', title: 'Other' };
  const { calls } = stubFetch(() => ({
    data: snapshot({ chats: settled ? [other] : [CHAT, other] }),
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <Titles chatId="here" />
    </QueryClientProvider>,
  );
  await screen.findByText('Garden');
  view.rerender(
    <QueryClientProvider client={client}>
      <Titles chatId="other" />
    </QueryClientProvider>,
  );
  await waitFor(() =>
    expect(client.getQueryState(['state', 'other'])).toMatchObject({
      status: 'success',
      fetchStatus: 'idle',
    }),
  );
  expect(calls.filter((c) => c.path === '/api/v1/workspace?chat=other')).toHaveLength(1);
  expect(screen.getByText('Garden')).toBeTruthy();

  settled = true;
  await act(() => refreshState(client));
  await waitFor(() => expect(screen.queryByText('Garden')).toBeNull());
  expect(screen.getByText('Other')).toBeTruthy();
});
