import { act, screen } from '@testing-library/react';
import { useState } from 'react';
import { WorkspaceLoading } from '@/app/WorkspaceLoading';
import { ApiError } from '@/data';
import { LiveContext, type LiveStatus } from '@/live/live-status';
import { renderInRouter, snapshot, workspaceValue } from '../workspace/harness';

async function open(error: ApiError | null, { chat = false, first = 'live' as LiveStatus } = {}) {
  const retry = vi.fn();
  let setStatus!: (status: LiveStatus) => void;
  function Page() {
    const [status, set] = useState<LiveStatus>(first);
    setStatus = set;
    return (
      <LiveContext.Provider
        value={{ status, retryAt: null, retryNow: () => {}, offline: false, catchingUp: false }}
      >
        <WorkspaceLoading error={error} chat={chat} retry={retry} />
      </LiveContext.Provider>
    );
  }
  await renderInRouter(<Page />, workspaceValue(snapshot()));
  return { retry, become: (status: LiveStatus) => act(async () => setStatus(status)) };
}
const fault = new ApiError('Something went wrong on the Botroom server. Try again.', {
  status: 500,
});

test('a page that failed while connected waits for the person instead of asking again in a loop', async () => {
  const { retry, become } = await open(fault);
  expect(retry).not.toHaveBeenCalled();
  await become('down');
  expect(retry).not.toHaveBeenCalled();
  await become('live');
  expect(retry).toHaveBeenCalledTimes(1);
});

test('the page says what is wrong and only offers Home when a conversation is the problem', async () => {
  await open(fault, { chat: true });
  expect(screen.getByRole('alert').textContent).toContain('This conversation didn’t load');
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Go home' })).toBeTruthy();
});

test('no connection says so and promises to open by itself', async () => {
  const lost = new ApiError('Can’t reach Botroom.', { network: true });
  await open(lost, { chat: true, first: 'down' });
  const text = screen.getByRole('alert').textContent;
  expect(text).toContain('Can’t reach Botroom');
  expect(text).toContain('opens by itself');
  expect(screen.queryByRole('button', { name: 'Go home' })).toBeNull();
});
