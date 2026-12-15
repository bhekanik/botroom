import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { AccountSection } from '@/settings/AccountSection';
import { renderInRouter, snapshot, stubFetch, workspaceValue } from '../workspace/harness';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const KEY = {
  id: 'pk1',
  name: 'MacBook passkey',
  createdAt: '2026-11-01T00:00:00Z',
  deviceType: 'singleDevice',
};

test('Remove passkey asks first: Keep posts nothing, and confirming sends that passkey once', async () => {
  const { calls } = stubFetch((path) => {
    switch (path) {
      case '/api/access':
        return { user: { name: 'Sam', email: 'owner@example.test' }, canInvite: true };
      case '/api/auth/passkey/list-user-passkeys':
        return [KEY];
      case '/api/v1/settings/connection':
        return new Response('{}', { status: 404 });
      default:
        return {};
    }
  });
  await renderInRouter(<AccountSection />, workspaceValue(snapshot()));
  const removals = () => calls.filter((c) => c.path === '/api/auth/passkey/delete-passkey');

  fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
  fireEvent.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Keep passkey' }),
  );
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(removals()).toHaveLength(0);

  fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  fireEvent.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove passkey' }),
  );
  await waitFor(() => expect(removals()).toHaveLength(1));
  expect(removals()[0]!.body).toEqual({ id: 'pk1' });
});
