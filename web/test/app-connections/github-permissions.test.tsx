import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { AccountsSection } from '@/app-connections';
import { renderWorkspace, snapshot, workspaceValue } from '../workspace/harness';

vi.mock('@/app-connections/CustomMcpSection', () => ({ CustomMcpSection: () => null }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const INITIAL_VIEW = {
  available: true,
  notice: 'Bots can read from these accounts.',
  apps: [
    {
      id: 'github',
      name: 'GitHub',
      permissions: {
        mode: 'provider_oauth',
        capabilities:
          'Read repositories, issues, pull requests, code, Actions workflow runs, jobs and checks; open issues, comments and pull requests (writes require approval where needed).',
        note: 'GitHub OAuth controls scopes and organization access. Private repos and Actions reads require repo scope, plus org approval where enabled.',
        canReauthorize: true,
        manageUrl: 'https://github.com/settings/applications',
      },
      connections: [
        {
          id: 'gh-1',
          identity: 'bhekanik',
          label: 'bhekanik',
          state: 'ready',
          reconnecting: false,
        },
      ],
    },
    {
      id: 'notion',
      name: 'Notion',
      connections: [
        {
          id: 'no-1',
          identity: null,
          label: 'Account 1',
          state: 'ready',
          reconnecting: false,
        },
      ],
    },
  ],
};

function renderAccounts() {
  return renderWorkspace(<AccountsSection />, workspaceValue(snapshot()));
}

test('GitHub ready connection shows accurate capabilities, provider manage link, and Reauthorize without fake toggles or scope creep', async () => {
  const posts: unknown[] = [];
  const popup = { opener: window, closed: false, location: { replace: vi.fn() }, close: vi.fn() };
  vi.stubGlobal(
    'open',
    vi.fn(() => popup),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return new Response(
          JSON.stringify({
            data: {
              view: {
                ...INITIAL_VIEW,
                apps: INITIAL_VIEW.apps.map((app) =>
                  app.id === 'github'
                    ? {
                        ...app,
                        connections: app.connections.map((c) => ({ ...c, reconnecting: true })),
                      }
                    : app,
                ),
              },
              connect: { connectionId: 'gh-1', url: 'https://connect.example.test/reauth' },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ data: INITIAL_VIEW }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );

  renderAccounts();

  await screen.findByRole('heading', { name: 'bhekanik' });
  expect(screen.getByText(/Actions workflow runs, jobs and checks/)).toBeTruthy();
  expect(screen.getByText(/Private repos and Actions reads require repo scope/)).toBeTruthy();
  expect(screen.queryAllByRole('checkbox')).toHaveLength(0);

  const manageLink = screen.getByRole('link', { name: /Manage on GitHub/ });
  expect(manageLink.getAttribute('href')).toBe('https://github.com/settings/applications');
  expect(manageLink.getAttribute('target')).toBe('_blank');
  expect(manageLink.getAttribute('rel')).toContain('noopener');
  expect(screen.queryByRole('link', { name: /Manage on Notion/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Reauthorize.*Account 1/ })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: /^Reauthorize.*bhekanik/ }));
  await waitFor(() => expect(posts).toEqual([{ action: 'reconnect', connectionId: 'gh-1' }]));
  await waitFor(() =>
    expect(popup.location.replace).toHaveBeenCalledWith('https://connect.example.test/reauth'),
  );
  expect(await screen.findByRole('button', { name: 'Cancel sign-in' })).toBeTruthy();
});

test('a failed GitHub reauthorize closes the sign-in tab and keeps the existing connection ready', async () => {
  const popup = { opener: window, closed: false, location: { replace: vi.fn() }, close: vi.fn() };
  vi.stubGlobal(
    'open',
    vi.fn(() => popup),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            error: { code: 'unavailable', message: 'The connection service did not answer.' },
          }),
          { status: 503, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ data: INITIAL_VIEW }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );

  renderAccounts();
  await screen.findByRole('heading', { name: 'bhekanik' });
  fireEvent.click(screen.getByRole('button', { name: /^Reauthorize.*bhekanik/ }));

  await waitFor(() => expect(popup.close).toHaveBeenCalledTimes(1));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'bhekanik' })).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Reauthorize.*bhekanik/ })).toBeTruthy();
});
