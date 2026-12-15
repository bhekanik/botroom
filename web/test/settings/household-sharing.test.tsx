import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { HouseholdSharing } from '@/settings/HouseholdSharing';
import { disconnectedOpenRouter } from './openrouter-fixtures';
import { disconnectedSubscription } from './subscription-fixtures';
import { voiceView } from '../voice/voice-fixture';
import {
  renderWorkspace,
  snapshot,
  stubFetch,
  v1Error,
  v1Only,
  workspaceValue,
} from '../workspace/harness';

afterEach(() => {
  vi.unstubAllGlobals();
});

const OPEN_ROUTER = '/api/v1/providers/openrouter';
const SUBSCRIPTION = '/api/v1/providers/subscription';
const emptyReads: Record<string, unknown> = {
  [OPEN_ROUTER]: disconnectedOpenRouter,
  [SUBSCRIPTION]: disconnectedSubscription,
  '/api/v1/providers/custom': { providers: [], limit: 5, storage: true },
  '/api/v1/voice': voiceView(),
  '/api/v1/web-search': {
    provider: 'brave',
    label: 'Brave Search',
    price: 'Pay per use',
    storage: true,
    allowed: true,
    connected: false,
    readable: null,
    last4: null,
    usingHouseholdKey: false,
    setup: { keysUrl: 'https://example.com/keys', linkLabel: 'Get a key', steps: [], cost: 'Free' },
    budget: { capMicros: null, spentMicros: 0, state: 'ok' },
  },
};

test('the empty state waits for every sharing read', async () => {
  let finishRead!: () => void;
  const pending = new Promise<void>((resolve) => {
    finishRead = resolve;
  });
  stubFetch(
    v1Only(async (path) => {
      if (path === OPEN_ROUTER) await pending;
      return emptyReads[path];
    }),
  );
  renderWorkspace(<HouseholdSharing />, workspaceValue(snapshot()));

  expect(screen.getByText('Loading shared keys…')).toBeTruthy();
  expect(screen.queryByText('Nothing to share yet')).toBeNull();

  finishRead();
  await screen.findByText('Nothing to share yet');
  expect(screen.queryByText('Loading shared keys…')).toBeNull();
});

test.each([false, true])(
  'a failed key read can retry with another key present: %s',
  async (shared) => {
    let attempts = 0;
    const { calls } = stubFetch(
      v1Only((path) => {
        if (path === OPEN_ROUTER) {
          attempts += 1;
          return attempts === 1
            ? v1Error('Provider settings unavailable', 500, 'internal')
            : { ...disconnectedOpenRouter, connected: true, householdCanUse: true };
        }
        if (path === SUBSCRIPTION && shared) {
          return { ...disconnectedSubscription, connected: true, householdCanUse: true };
        }
        return emptyReads[path];
      }),
    );
    renderWorkspace(<HouseholdSharing />, workspaceValue(snapshot()));

    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.getByRole('alert').textContent).toBe('Couldn’t load all shared keys');
    expect(screen.queryByText('Nothing to share yet')).toBeNull();
    expect(Boolean(screen.queryByRole('switch', { name: 'ChatGPT sign-in' }))).toBe(shared);
    fireEvent.click(retry);

    await screen.findByRole('switch', { name: 'OpenRouter key' });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(attempts).toBe(2);
    expect(calls.filter((call) => call.path === SUBSCRIPTION)).toHaveLength(1);
    expect(calls.every((call) => call.body === undefined)).toBe(true);
  },
);

test('the owner sees each key the household can use, and the switch asks the server then reloads', async () => {
  const shared: Record<string, boolean> = { openrouter: true, chatgpt: true };
  const router = () => ({
    ...disconnectedOpenRouter,
    connected: true,
    readable: true,
    last4: '1234',
    householdCanUse: shared.openrouter,
  });
  const subscription = () => ({
    ...disconnectedSubscription,
    connected: true,
    householdCanUse: shared.chatgpt,
  });
  const { posts } = stubFetch(
    v1Only((path, body) => {
      if (path === '/api/v1/providers/openrouter') return router();
      if (path === '/api/v1/providers/subscription') return subscription();
      if (path !== '/api/v1/household/sharing') return {};
      const change = body as { service: string; enabled: boolean };
      shared[change.service] = change.enabled;
      return change;
    }),
  );
  const changes = () =>
    posts()
      .filter((call) => call.path === '/api/v1/household/sharing')
      .map((call) => call.body);
  const checked = (name: string) =>
    screen.getByRole('switch', { name }).getAttribute('aria-checked');
  renderWorkspace(<HouseholdSharing />, workspaceValue(snapshot()));
  await screen.findByRole('switch', { name: 'OpenRouter key' });
  await screen.findByRole('switch', { name: 'ChatGPT sign-in' });
  expect(checked('OpenRouter key')).toBe('true');
  fireEvent.click(screen.getByRole('switch', { name: 'ChatGPT sign-in' }));
  await waitFor(() => expect(checked('ChatGPT sign-in')).toBe('false'));
  expect(changes()).toEqual([{ service: 'chatgpt', enabled: false }]);
  expect(checked('OpenRouter key')).toBe('true');
  fireEvent.click(screen.getByRole('switch', { name: 'OpenRouter key' }));
  await waitFor(() => expect(checked('OpenRouter key')).toBe('false'));
  expect(changes().slice(1)).toEqual([{ service: 'openrouter', enabled: false }]);
  expect(checked('ChatGPT sign-in')).toBe('false');
});
