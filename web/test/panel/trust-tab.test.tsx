import { trustFixture, type TrustFixture } from '../workspace/trust-fixture';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { TrustTab } from '@/panel/trust/TrustTab';
import { MemoryTab } from '@/panel/memory/MemoryTab';
import { ComputerTab } from '@/panel/computer/ComputerTab';
import { WorkTab } from '@/panel/work/WorkTab';
import { SafetySection } from '@/settings/SafetySection';
import { trustQuery } from '@/settings/settings-queries';
import type { TrustRead } from '../../../contracts/generated/api-types.generated.ts';
import {
  renderInRouter,
  snapshot,
  stubFetch,
  v1Error,
  v1 as envelope,
  workspaceValue,
} from '../workspace/harness';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const v1 = (respond: (path: string, body: unknown) => TrustFixture | Response) =>
  envelope((path, body) => {
    const value = respond(path, body);
    return path === '/api/v1/trust' && !(value instanceof Response) ? trustFixture(value) : value;
  });

const GRANT = {
  id: 'cap_1',
  botId: 'bot',
  sink: 'net.send',
  scope: { recipients: ['sam@example.com'] },
  dataClass: 'private',
  expiresAt: 1_800_000_000_000,
  lastUsedAt: Date.now() - 12 * 60_000,
};
const STATUS = (extra: Record<string, unknown> = {}) => ({
  botId: 'bot',
  botName: 'Researcher',
  privateData: { reads: 3, lastAt: 1_800_000_000_000 },
  untrustedContent: { reads: 0, lastAt: null },
  egress: [],
  ...extra,
});
const render = async (overrides: Record<string, unknown> = {}) => {
  const state = snapshot(overrides);
  return renderInRouter(<TrustTab bot={state.bots[0]!} />, workspaceValue(state));
};
const COMPUTER = {
  state: 'running',
  host: 'Rack server',
  passedOver: [],
  minutesThisMonth: 1,
  controlledBy: null,
};
const CLOUD = { enabled: true, computers: [], jobs: [], notice: '' };
const hostedBy = (boundary: string) =>
  v1((path) =>
    path === '/api/v1/trust/computers'
      ? { computers: [{ id: 'w', name: 'Rack server', online: true, boundaries: [boundary] }] }
      : { capabilities: [], audit: [], status: [STATUS()] },
  );

test('this bot’s grants show crossing, destination, last used and expiry, and revoke in place', async () => {
  let capabilities = [GRANT];
  const { calls } = stubFetch(
    v1((path) => {
      if (path.endsWith('/revoke')) {
        capabilities = [];
        return { capabilities };
      }
      return { capabilities, audit: [], status: [STATUS()] };
    }),
  );
  await render();
  const reach = within(await screen.findByRole('region', { name: 'Can reach' }));
  expect(await reach.findByText('Send to sam@example.com')).toBeTruthy();
  expect(reach.getByText(/^Last used 12m ago · Until /)).toBeTruthy();
  fireEvent.click(reach.getByRole('button', { name: 'Revoke send to sam@example.com' }));
  const confirm = await screen.findByRole('alertdialog');
  fireEvent.click(within(confirm).getByRole('button', { name: 'Revoke grant' }));
  expect((await reach.findByRole('status')).textContent).toBe('Revoked · send to sam@example.com');
  expect(
    calls.find((call) => call.path === '/api/v1/trust/capabilities/cap_1/revoke')?.body,
  ).toEqual({});
  await waitFor(() => expect(reach.queryByText('Send to sam@example.com')).toBeNull());
});

test('a confirmed revoke removes the grant from both views even when Trust reload fails', async () => {
  let revoked = false;
  let failRead = true;
  stubFetch(
    v1((path) => {
      if (path.endsWith('/revoke')) {
        revoked = true;
        return { capabilities: [] };
      }
      if (revoked && failRead) return v1Error('Trust unavailable.', 500);
      return {
        capabilities: revoked ? [] : [GRANT],
        audit: [],
        status: [STATUS(revoked ? { privateData: { reads: 0, lastAt: null } } : {})],
      };
    }),
  );
  const { client } = await render();
  const cached = await client.fetchQuery(trustQuery);
  expect(cached.capabilities.map((grant) => grant.id)).toEqual([GRANT.id]);
  fireEvent.click(await screen.findByRole('button', { name: 'Revoke send to sam@example.com' }));
  const confirm = await screen.findByRole('alertdialog');
  fireEvent.click(within(confirm).getByRole('button', { name: 'Revoke grant' }));

  const reload = await screen.findByRole('button', { name: 'Try again' });
  expect(screen.getByRole('alert').textContent).toContain('Could not refresh Trust status');
  expect(screen.getByText('Revoked · send to sam@example.com')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Revoke send to sam@example.com' })).toBeNull();
  expect(client.getQueryData<TrustRead>(trustQuery.queryKey)?.capabilities).toEqual([]);
  expect(client.getQueryState(trustQuery.queryKey)?.isInvalidated).toBe(true);

  failRead = false;
  fireEvent.click(reload);
  expect(await screen.findByText('Has not read private data')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect((await client.fetchQuery(trustQuery)).capabilities).toEqual([]);
});

test('a bot’s computer states how its internet is reached, never that nothing can leave without asking', async () => {
  stubFetch(hostedBy('hard'));
  const proxied = await render({ cloud: CLOUD, botComputers: { bot: COMPUTER } });
  fireEvent.click(await screen.findByRole('button', { name: /Show evidence: Can send out/ }));
  expect(
    screen.getByText(/Its own computer can open any public website without asking/),
  ).toBeTruthy();
  expect(screen.queryByText(/Nothing can leave without asking/)).toBeNull();
  proxied.unmount();
  stubFetch(hostedBy('open'));
  await render({ cloud: CLOUD, botComputers: { bot: COMPUTER } });
  fireEvent.click(await screen.findByRole('button', { name: /Show evidence: Can send out/ }));
  expect(await screen.findByText(/Its own computer reaches the internet directly/)).toBeTruthy();
});

test('revoking a grant in Safety immediately updates an open Trust tab', async () => {
  let revoked = false;
  stubFetch(
    v1((path) => {
      if (path.endsWith('/revoke')) {
        revoked = true;
        return { capabilities: [] };
      }
      if (revoked) return v1Error('Trust unavailable.', 500);
      return { capabilities: [GRANT], audit: [], status: [STATUS()] };
    }),
  );
  const state = snapshot({ policy: { revision: 1, rules: [], autoReview: false } });
  await renderInRouter(
    <>
      <TrustTab bot={state.bots[0]!} />
      <SafetySection go={() => {}} />
    </>,
    workspaceValue(state),
  );
  const reach = within(await screen.findByRole('region', { name: 'Can reach' }));
  expect(await reach.findByRole('button', { name: 'Revoke send to sam@example.com' })).toBeTruthy();
  const safetyRevoke = screen
    .getAllByRole('button', { name: /Revoke/ })
    .find((button) => !reach.queryAllByRole('button').includes(button));
  expect(safetyRevoke).toBeTruthy();
  fireEvent.click(safetyRevoke!);
  const confirm = await screen.findByRole('alertdialog');
  fireEvent.click(within(confirm).getByRole('button', { name: 'Revoke grant' }));
  await waitFor(() =>
    expect(reach.queryByRole('button', { name: 'Revoke send to sam@example.com' })).toBeNull(),
  );
});

test('Try again stays mounted, guards repeat clicks in flight, and keeps focus across consecutive 500s', async () => {
  let reads = 0;
  let releaseSecondFail!: (response: Response) => void;
  stubFetch(async (path) => {
    if (path.endsWith('/revoke'))
      return new Response(JSON.stringify({ data: { capabilities: [] } }));
    reads++;
    if (reads === 1)
      return new Response(
        JSON.stringify({
          data: trustFixture({ capabilities: [GRANT], audit: [], status: [STATUS()] }),
        }),
      );
    if (reads === 2) return v1Error('Trust unavailable.', 500);
    return new Promise<Response>((resolve) => {
      releaseSecondFail = resolve;
    });
  });
  await render();
  fireEvent.click(await screen.findByRole('button', { name: 'Revoke send to sam@example.com' }));
  const confirm = await screen.findByRole('alertdialog');
  fireEvent.click(within(confirm).getByRole('button', { name: 'Revoke grant' }));

  const retry = await screen.findByRole('button', { name: 'Try again' });
  retry.focus();
  expect(document.activeElement).toBe(retry);
  fireEvent.click(retry);
  await waitFor(() => expect(reads).toBe(3));
  expect(retry.getAttribute('aria-disabled')).toBe('true');
  expect(document.activeElement).toBe(retry);
  fireEvent.click(retry);
  expect(reads).toBe(3);

  await act(async () => releaseSecondFail(v1Error('Still down.', 500)));
  await waitFor(() => expect(retry.textContent).toBe('Try again'));
  expect(document.activeElement).toBe(retry);
  expect(screen.queryByRole('button', { name: 'Revoke send to sam@example.com' })).toBeNull();
});

test('Try again keeps focus during retry even after an initial Trust 500 with no cached data', async () => {
  let reads = 0;
  let releaseRetry!: (response: Response) => void;
  stubFetch(async () => {
    reads++;
    if (reads === 1) return v1Error('Trust unavailable.', 500);
    return new Promise<Response>((resolve) => {
      releaseRetry = resolve;
    });
  });
  await render();
  const retry = await screen.findByRole('button', { name: 'Try again' });
  retry.focus();
  expect(document.activeElement).toBe(retry);
  fireEvent.click(retry);
  await waitFor(() => expect(reads).toBe(2));
  expect(retry.getAttribute('aria-disabled')).toBe('true');
  expect(document.activeElement).toBe(retry);

  await act(async () => releaseRetry(v1Error('Still down.', 500)));
  await waitFor(() => expect(retry.textContent).toBe('Try again'));
  expect(document.activeElement).toBe(retry);
});

test('Safety shows a refresh error and focus-preserving Try again even when cached data exists', async () => {
  let revoked = false;
  let reads = 0;
  stubFetch(
    v1((path) => {
      if (path.endsWith('/revoke')) {
        revoked = true;
        return { capabilities: [] };
      }
      reads++;
      if (revoked) return v1Error('Trust unavailable.', 500);
      return { capabilities: [GRANT], audit: [], status: [STATUS()] };
    }),
  );
  const state = snapshot({ policy: { revision: 1, rules: [], autoReview: false } });
  await renderInRouter(<SafetySection go={() => {}} />, workspaceValue(state));
  fireEvent.click(await screen.findByRole('button', { name: /Revoke/ }));
  const confirm = await screen.findByRole('alertdialog');
  fireEvent.click(within(confirm).getByRole('button', { name: 'Revoke grant' }));

  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('Could not refresh what is allowed');
  const retry = within(alert).getByRole('button', { name: 'Try again' });
  retry.focus();
  fireEvent.click(retry);
  await waitFor(() => expect(reads).toBeGreaterThanOrEqual(3));
  expect(document.activeElement).toBe(retry);
});

test('Memory, Trust, Computer, and Work show loading states instead of empty claims while switching chats', async () => {
  stubFetch(v1(() => ({ capabilities: [], audit: [], status: [STATUS()] })));
  const state = snapshot();
  await renderInRouter(
    <>
      <TrustTab bot={state.bots[0]!} />
      <MemoryTab bot={state.bots[0]!} />
      <ComputerTab bot={state.bots[0]!} />
      <WorkTab bot={state.bots[0]!} />
    </>,
    workspaceValue(state, { chatId: null, loadingChat: true }),
  );
  expect(screen.getByText('Loading sources…')).toBeTruthy();
  expect(screen.getByText('Loading memory…')).toBeTruthy();
  expect(screen.getByText('Loading computer…')).toBeTruthy();
  expect(screen.getByText('Loading work…')).toBeTruthy();
  expect(screen.queryByText('Nothing from outside in the latest request.')).toBeNull();
  expect(screen.queryByText(/Talk to .* first to see what it remembers/)).toBeNull();
  expect(screen.queryByText(/hasn’t saved any notes yet/)).toBeNull();
  expect(screen.queryByText(/Nothing has been summarised/)).toBeNull();
  expect(screen.queryByText(/isn’t using a computer/)).toBeNull();
  expect(screen.queryByText(/No open work/)).toBeNull();
});

test('Trust shows loading states for grants and crossings until the first Trust read finishes', async () => {
  let releaseTrust!: (response: Response) => void;
  stubFetch(
    async () =>
      new Promise<Response>((resolve) => {
        releaseTrust = resolve;
      }),
  );
  const state = snapshot();
  await renderInRouter(
    <TrustTab bot={state.bots[0]!} />,
    workspaceValue(state, { loadingChat: true }),
  );
  expect(screen.getByText('Loading sources…')).toBeTruthy();
  expect(screen.getByText('Loading grants…')).toBeTruthy();
  expect(screen.getByText('Loading crossings…')).toBeTruthy();
  expect(screen.queryByText('No grants yet.')).toBeNull();
  expect(screen.queryByText('No crossings yet.')).toBeNull();

  await act(async () =>
    releaseTrust(
      new Response(
        JSON.stringify({
          data: trustFixture({ capabilities: [GRANT], audit: [], status: [STATUS()] }),
          meta: { requestId: 'r', contractVersion: 'v' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    ),
  );
  expect(await screen.findByText('Send to sam@example.com')).toBeTruthy();
  expect(screen.getByText('No crossings yet.')).toBeTruthy();
  expect(screen.getByText('Loading sources…')).toBeTruthy();
});

test('workspace-wide grants show as read-only in TrustTab without a Revoke button', async () => {
  stubFetch(
    v1(() => ({
      capabilities: [
        GRANT,
        {
          ...GRANT,
          id: 'cap_global',
          botId: '*',
          sink: 'net.read',
          scope: { hosts: ['docs.example.com'] },
        },
      ],
      audit: [],
      status: [STATUS()],
    })),
  );
  await render();
  const reach = within(await screen.findByRole('region', { name: 'Can reach' }));
  expect(await reach.findByText('Read from docs.example.com')).toBeTruthy();
  expect(reach.getByRole('button', { name: 'Revoke send to sam@example.com' })).toBeTruthy();
  expect(reach.queryByRole('button', { name: /docs\.example\.com/ })).toBeNull();
  expect(screen.queryByText('Secrets')).toBeNull();
});
