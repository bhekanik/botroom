import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { WebSearchSection } from '@/settings/web-search/WebSearchSection';
import { renderInRouter, snapshot, stubFetch, v1Only, workspaceValue } from '../workspace/harness';

afterEach(() => vi.unstubAllGlobals());

test('Web search saves a masked Treg key and lets the account pause and resume without entering it again', async () => {
  let enabled = false;
  let connected = false;
  const { posts } = stubFetch(
    v1Only((path, body) => {
      if (path === '/api/v1/web-search/key') {
        connected = true;
        enabled = !(
          body &&
          typeof body === 'object' &&
          'enabled' in body &&
          body.enabled === false
        );
      }
      return {
        provider: 'tavily',
        label: 'Tavily',
        price: '',
        storage: true,
        allowed: true,
        connected: true,
        readable: true,
        last4: '1234',
        usingHouseholdKey: false,
        setup: {
          keysUrl: 'https://example.com/keys',
          linkLabel: 'Get a key',
          steps: [],
          cost: 'Free',
        },
        budget: { capMicros: null, spentMicros: 0, state: 'ok' },
        treg: {
          enabled,
          connected,
          last4: connected ? '5678' : null,
          readable: connected ? true : null,
        },
      };
    }),
  );
  await renderInRouter(<WebSearchSection />, workspaceValue(snapshot()));
  fireEvent.click(await screen.findByRole('button', { name: 'Add key' }));
  const field = screen.getByLabelText('Treg API key', { selector: 'input' });
  expect(field.getAttribute('type')).toBe('password');
  fireEvent.change(field, { target: { value: 'sample-token-5678' } });
  fireEvent.click(screen.getByRole('button', { name: 'Check and save' }));
  await screen.findByText('Key ending 5678.');
  const toggle = () => screen.getByRole('switch', { name: 'Use Treg' });
  for (const state of [false, true]) {
    await waitFor(() => expect(toggle().hasAttribute('disabled')).toBe(false));
    fireEvent.click(toggle());
    await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe(String(state)));
  }
  expect(
    posts()
      .filter((call) => call.path === '/api/v1/web-search/key')
      .map((call) => call.body),
  ).toEqual([
    { provider: 'treg', key: 'sample-token-5678' },
    { provider: 'treg', enabled: false },
    { provider: 'treg', enabled: true },
  ]);
});
