import { fireEvent, screen, waitFor } from '@testing-library/react';
import { GrantLine } from '@/decision-cards';
import {
  renderWorkspace,
  snapshot,
  stubFetch,
  v1Error,
  workspaceValue,
  BOT,
} from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => vi.unstubAllGlobals());

const DAY = 86_400_000;
const SINCE = Date.parse('2026-11-12T10:00:00Z');

test('Undo revokes each capability once and says it was undone; a refusal leaves the line and says why', async () => {
  let refuse = true;
  const { posts } = stubFetch((path) =>
    path === '/api/v1/trust/capabilities/cap-1/revoke' && refuse
      ? v1Error('Only this capability’s owner can revoke it.', 403, 'operation_denied')
      : { capabilities: [] },
  );
  renderWorkspace(
    <GrantLine
      id="policy-1"
      crossing="Read booking.com"
      expiresAt={SINCE + 90 * DAY}
      since={SINCE}
      capabilityIds={['cap-1', 'cap-2']}
    />,
    workspaceValue(snapshot({ bots: [BOT] }), { botId: 'bot' }),
  );
  expect(
    screen.getByText('You gave Researcher access to read booking.com for 90 days').closest('p')!
      .textContent,
  ).toContain('· Undo');
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Only this capability’s owner can revoke it.',
  );
  expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
  refuse = false;
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(screen.getByText(/can no longer read booking\.com/)).toBeTruthy());
  expect(posts().map((c) => c.path)).toEqual(
    ['cap-1', 'cap-1', 'cap-2'].map((id) => `/api/v1/trust/capabilities/${id}/revoke`),
  );
});

test('a server-revoked grant stays undone on reload and an expired grant hides Undo', () => {
  const { unmount } = renderWorkspace(
    <GrantLine
      id="policy-2"
      crossing="Read booking.com"
      expiresAt={SINCE + 90 * DAY}
      since={SINCE}
      capabilityIds={['cap-1']}
      live={false}
      revoked
    />,
    workspaceValue(snapshot({ bots: [BOT] }), { botId: 'bot' }),
  );
  expect(screen.getByText(/can no longer read booking\.com\. You undid it\./)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  unmount();

  renderWorkspace(
    <GrantLine
      id="policy-3"
      crossing="Read booking.com"
      expiresAt={SINCE + 90 * DAY}
      since={SINCE}
      capabilityIds={['cap-2']}
      live={false}
    />,
    workspaceValue(snapshot({ bots: [BOT] }), { botId: 'bot' }),
  );
  expect(screen.getByText(/You gave Researcher access to read booking\.com/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});
