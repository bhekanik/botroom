import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { stateKey, type WorkspaceState } from '@/data';
import { refreshState, useWorkspaceState } from '@/live/state';
import { snapshot, stubFetch, v1Error } from '../workspace/harness';

afterEach(() => {
  vi.unstubAllGlobals();
});

function Chat() {
  const { data, error } = useWorkspaceState('here');
  return (
    <>
      <p>{data?.bots[0]?.name}</p>
      {error && <p role="alert">{error.message}</p>}
    </>
  );
}

test('a failed refresh stays on record through live updates, and only a real read clears it', async () => {
  let down = false;
  stubFetch(() => (down ? v1Error('Internal error', 500, 'internal') : { data: snapshot() }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Chat />
    </QueryClientProvider>,
  );
  await screen.findByText('Researcher');
  expect(screen.queryByRole('alert')).toBeNull();

  down = true;
  await act(() => refreshState(client));
  expect(await screen.findByRole('alert')).toBeTruthy();
  act(() => {
    client.setQueryData<WorkspaceState>(stateKey('here'), (state) => state && { ...state });
  });
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.getByText('Researcher')).toBeTruthy();

  down = false;
  await act(() => refreshState(client));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});
