import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { AdvancedSection } from '@/settings/AdvancedSection';
import {
  renderInRouter,
  snapshot,
  stubFetch,
  v1,
  v1Error,
  workspaceValue,
} from '../workspace/harness';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SECRET = 'brt_k3JcQm0v8WnZ1p9xYh2dLrT7uAeBsFgNiOoPqRvS5wX';
const NOW = Date.now();
const token = (id: string, name: string) => ({
  id,
  name,
  scopes: ['chat', 'read'],
  bots: null,
  created: NOW - 1000,
  expires: NOW + 7 * 86_400_000,
  lastUsed: null,
  expired: false,
});

function account(revokeFails = false, incompleteCreate = false) {
  let tokens = [token('t1', 'Laptop script'), token('t2', 'Kitchen display')];
  const tokenOperations = v1((path, body) => {
    switch (path) {
      case '/api/v1/tokens':
        if (body === undefined) return { tokens };
        tokens = [token('t3', (body as { name: string }).name), ...tokens];
        return incompleteCreate
          ? { id: 't3', token: SECRET, name: (body as { name: string }).name }
          : { ...tokens[0], token: SECRET };
      case '/api/v1/tokens/t1/revoke':
      case '/api/v1/tokens/t2/revoke':
        return revokeFails
          ? v1Error('Cannot connect to Botroom.', 503, 'unavailable')
          : { revoked: true };
      default:
        return {};
    }
  });
  return stubFetch((path, body) => {
    switch (path) {
      case '/api/access':
        return {
          user: { name: 'Sam', email: 'owner@example.test' },
          canInvite: false,
          recentSignIn: true,
        };
      case '/api/auth/passkey/list-user-passkeys':
        return [];
      case '/api/v1/settings/connection':
        return new Response('{}', { status: 404 });
      default:
        return tokenOperations(path, body);
    }
  });
}

test('the value of a new token shows once; Revoke removes the row and asks nothing', async () => {
  const { calls } = account();
  await renderInRouter(<AdvancedSection />, workspaceValue(snapshot()));
  expect(await screen.findByText('Laptop script')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'New token' }));
  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Nightly report' } });
  fireEvent.click(screen.getByRole('button', { name: 'Make token' }));
  expect((await screen.findByLabelText('Token value')).textContent).toBe(SECRET);
  expect(
    calls.find((call) => call.path === '/api/v1/tokens' && call.body !== undefined)!.body,
  ).toEqual({ name: 'Nightly report', scopes: ['chat', 'read'], bots: null, days: 7 });
  expect(screen.getByRole('button', { name: 'Copy token' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  expect(screen.queryByText(SECRET)).toBeNull();
  expect(await screen.findByText('Nightly report')).toBeTruthy();
  expect(document.body.textContent).not.toContain(SECRET);

  fireEvent.click(screen.getByRole('button', { name: 'Revoke Laptop script' }));
  await waitFor(() => expect(screen.queryByText('Laptop script')).toBeNull());
  expect(screen.queryByRole('alertdialog')).toBeNull();
  await waitFor(() =>
    expect(calls.filter((call) => call.path === '/api/v1/tokens/t1/revoke')).toHaveLength(1),
  );
  expect(calls.find((call) => call.path === '/api/v1/tokens/t1/revoke')!.body).toEqual({});
});

test('an incomplete accepted creation keeps the form and reload reads metadata without another creation or secret', async () => {
  const { calls } = account(false, true);
  const view = await renderInRouter(<AdvancedSection />, workspaceValue(snapshot()));
  await screen.findByText('Laptop script');
  fireEvent.click(screen.getByRole('button', { name: 'New token' }));
  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Accepted once' } });
  fireEvent.click(screen.getByRole('button', { name: 'Make token' }));
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Couldn’t confirm the token. Reload your tokens before making another.',
  );
  expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Accepted once');
  expect(screen.queryByLabelText('Token value')).toBeNull();
  expect(document.body.textContent).not.toContain(SECRET);
  expect(
    calls.filter((call) => call.path === '/api/v1/tokens' && call.body !== undefined),
  ).toHaveLength(1);
  view.unmount();
  await renderInRouter(<AdvancedSection />, workspaceValue(snapshot()));
  expect(await screen.findByText('Accepted once')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(document.body.textContent).not.toContain(SECRET);
  expect(
    calls.filter((call) => call.path === '/api/v1/tokens' && call.body !== undefined),
  ).toHaveLength(1);
});
