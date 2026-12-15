import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MoreConnectors } from '@/app-connections/MoreConnectors';
import { LiveContext } from '@/live/live-status';
import { AboutYouSection } from '@/settings/AboutYouSection';
import { AdvancedSection } from '@/settings/AdvancedSection';
import { PageExpiryGroup } from '@/settings/PageExpiryGroup';
import {
  renderInRouter,
  renderWorkspace,
  snapshot,
  stubFetch,
  v1Error,
  workspaceValue,
} from '../workspace/harness';
import { trustFixture } from '../workspace/trust-fixture';

afterEach(() => vi.unstubAllGlobals());

test('Home & search links to matching tools and only reports no matches on its own tab', () => {
  const go = vi.fn();
  const tab = (query: string, showEmpty = true) => (
    <MoreConnectors query={query} go={go} showEmpty={showEmpty} />
  );
  const view = render(tab('phone calls'));
  fireEvent.click(screen.getByRole('button', { name: /^Phone/ }));
  expect(go).toHaveBeenCalledWith('phone');
  view.rerender(tab('fitbit'));
  fireEvent.click(screen.getByRole('button', { name: /^Apple Health/ }));
  expect(go).toHaveBeenCalledWith('apple-health');
  view.rerender(tab('firecrawl'));
  expect(screen.getByRole('button').textContent).toContain('Job search');
  view.rerender(tab('gmail'));
  expect(screen.getByRole('status').textContent).toContain('No tools match');
  view.rerender(tab('gmail', false));
  expect(screen.queryByRole('status')).toBeNull();
});

test('page expiry stays disabled after failure until Try again reads the saved value', async () => {
  let failed = true;
  stubFetch(() => (failed ? v1Error('Unavailable') : { expiryDays: 30 }));
  renderWorkspace(<PageExpiryGroup />, workspaceValue(snapshot()));
  const retry = await screen.findByRole('button', { name: 'Try again' });
  const select = screen.getByRole('combobox', { name: 'Keep pages for' });
  expect(select.hasAttribute('disabled') || select.getAttribute('aria-disabled') === 'true').toBe(
    true,
  );
  failed = false;
  fireEvent.click(retry);
  await screen.findByText('30 days');
  expect(select.hasAttribute('disabled') || select.getAttribute('aria-disabled') === 'true').toBe(
    false,
  );
  expect(screen.queryByText('Couldn’t load how long to keep pages.')).toBeNull();
});

test('Advanced reports a dropped connection and can retry the approval numbers', async () => {
  let failed = true;
  stubFetch((path) =>
    path === '/api/v1/trust' ? (failed ? v1Error('Unavailable') : trustFixture()) : { tokens: [] },
  );
  const value = {
    status: 'down' as const,
    offline: false,
    catchingUp: false,
    retryAt: null,
    retryNow: vi.fn(),
  };
  renderWorkspace(
    <LiveContext.Provider value={value}>
      <AdvancedSection />
    </LiveContext.Provider>,
    workspaceValue(snapshot()),
  );
  expect(screen.getByText('Reconnecting…')).toBeTruthy();
  const error = await screen.findByText('Couldn’t load approval numbers.');
  failed = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByRole('heading', { name: 'Approval numbers' });
  expect(error.isConnected).toBe(false);
});

test.each([
  [null, '/', 'Ava', '/b/a'],
  ['b', '/b/b/c/desk', 'Ben', '/b/b/c/desk'],
] as const)(
  'About you names the bot whose memory opens from %s',
  async (botId, path, name, expected) => {
    stubFetch(() => ({
      enabled: true,
      name: 'BK',
      categories: [],
      sensitiveCategories: [],
      limits: { text: 300, quote: 300, entries: 100 },
      entries: [],
    }));
    const value = workspaceValue(
      snapshot({
        bots: [
          { id: 'a', name: 'Ava' },
          { id: 'b', name: 'Ben' },
        ],
      }),
      { botId },
    );
    const { router } = await renderInRouter(<AboutYouSection />, value, path + '?settings=about');
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp('What ' + name + ' remembers') }),
    );
    await waitFor(() => expect(router.state.location.href).toBe(expected + '?panel=memory'));
  },
);
