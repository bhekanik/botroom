import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { WorkTab } from '@/panel/work/WorkTab';
import { panelSnapshot, stateKey } from '@/data';
import { fetchState, refreshState, withoutChatScope } from '@/live/state';
import {
  snapshot,
  renderWorkspace,
  stubFetch as stubRaw,
  v1Error,
  workspaceValue,
} from '../workspace/harness';

const stubFetch: typeof stubRaw = (respond) =>
  stubRaw((path, body) => {
    if (path.endsWith('/webhooks')) return { webhooks: [], webhookOrigin: null };
    return respond?.(path, body) ?? {};
  });

const raw = {
  id: 'pause-journey',
  title: 'Compare fares',
  status: 'open',
  revision: 7,
  canControl: true,
  doneWhen: 'Save the comparison',
  evidence: 'First fares saved',
  goal: {
    state: 'working',
    lines: [],
    endsAt: Date.now() + 86400000,
    spentMicros: 100,
    spendLimitMicros: 5000000,
  },
  watch: { url: 'https://example.test/fares', everyMinutes: 5, failures: 0 },
};
const bot = snapshot().bots[0]!;
afterEach(() => vi.unstubAllGlobals());

test('a chat switch keeps only account data and Work shows a loading state', () => {
  const state = snapshot({
    work: [raw],
    trust: { labels: { sources: [{ name: 'Previous source' }] } },
    cloud: { chatOnly: true },
    wakeResults: ['Previous wake'],
    artifacts: [{ id: 'previous-file' }],
    unknownChatField: 'Previous data',
  });
  expect(state.trust).not.toBeNull();
  const placeholder = withoutChatScope(state);
  expect(placeholder.bots).toBe(state.bots);
  expect(placeholder.chats).toBe(state.chats);
  expect(placeholder.trust).toBeNull();
  expect(placeholder.wakeResults).toEqual([]);
  expect(placeholder).not.toHaveProperty('unknownChatField');
  expect(panelSnapshot(placeholder)).toMatchObject({ work: [], cloud: null, artifacts: [] });

  const tab = <WorkTab bot={bot} />;
  const view = renderWorkspace(tab, workspaceValue(state));
  expect(screen.getByRole('button', { name: 'Pause Compare fares' })).toBeTruthy();
  view.rerenderWith(workspaceValue(state, { chatId: 'other', loadingChat: true }));
  expect(screen.getByRole('status').textContent).toBe('Loading work…');
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByText(/No open work/)).toBeNull();
  view.rerenderWith(workspaceValue(snapshot(), { chatId: 'other' }));
  expect(screen.getByText(/No open work/)).toBeTruthy();
});

test('pause waits for the server, keeps focus and evidence, and pausing never offers resume', async () => {
  let confirm!: (value: unknown) => void;
  stubFetch(
    () =>
      new Promise((resolve) => {
        confirm = resolve;
      }),
  );
  const state = snapshot({ work: [{ ...raw, id: 'pending-pause' }] });
  const view = renderWorkspace(<WorkTab bot={bot} />, workspaceValue(state));
  const button = screen.getByRole('button', { name: 'Pause Compare fares' });
  button.focus();
  fireEvent.click(button);
  expect(
    screen
      .getByRole('button', { name: 'Requesting pause… Compare fares' })
      .getAttribute('aria-disabled'),
  ).toBe('true');
  expect(screen.queryByText('Paused', { exact: true })).toBeNull();
  await act(async () =>
    confirm({ item: { ...raw, id: 'pending-pause', status: 'pausing', revision: 8 } }),
  );
  expect(screen.getByText('Pausing', { exact: true })).toBeTruthy();
  expect(screen.queryByText('Working on its own')).toBeNull();
  expect(screen.queryByRole('button', { name: /^Resume / })).toBeNull();
  expect(screen.getByRole('button', { name: 'Pausing… Compare fares' })).toBe(
    document.activeElement,
  );
  expect(screen.getByText('Evidence: First fares saved')).toBeTruthy();
  expect(screen.getByText(/Watching: example.test/)).toBeTruthy();
  view.rerenderWith(
    workspaceValue(
      snapshot({ work: [{ ...raw, id: 'pending-pause', status: 'paused', revision: 9 }] }),
    ),
  );
  expect(screen.getByRole('button', { name: 'Resume Compare fares' })).toBe(document.activeElement);
  expect(screen.getByText('Paused', { exact: true })).toBeTruthy();
});

test('uncertain retry preserves the operation, revision and desired pause across a server refresh', async () => {
  let count = 0;
  const { calls } = stubFetch(() => {
    if (++count === 1) throw new Error('Lost response');
    return { item: { ...raw, id: 'uncertain-pause', status: 'paused', revision: 8 } };
  });
  const state = snapshot({ work: [{ ...raw, id: 'uncertain-pause' }] });
  const view = renderWorkspace(<WorkTab bot={bot} />, workspaceValue(state));
  fireEvent.click(screen.getByRole('button', { name: 'Pause Compare fares' }));
  expect(await screen.findByRole('alert')).toHaveProperty(
    'textContent',
    'Can’t reach Botroom. Check your connection, then try again.',
  );
  view.unmount();
  renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(
      snapshot({ work: [{ ...raw, id: 'uncertain-pause', status: 'paused', revision: 8 }] }),
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Retry pause Compare fares' }));
  await screen.findByRole('button', { name: 'Resume Compare fares' });
  const pauses = calls.filter((call) => call.path.includes('/work-items/'));
  expect(pauses.map((call) => call.path)).toEqual([
    '/api/v1/work-items/uncertain-pause/pause',
    '/api/v1/work-items/uncertain-pause/pause',
  ]);
  expect(pauses[0]!.body).toEqual(pauses[1]!.body);
  expect(pauses[0]!.body).toEqual({ operationId: expect.any(String), expectedRevision: 7 });
});

test('resume refusal stays beside the work and never turns an ended approval into success', async () => {
  stubFetch(() => v1Error('This goal ended. Start a new goal in the conversation.', 400));
  renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(snapshot({ work: [{ ...raw, id: 'refused-resume', status: 'paused' }] })),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Resume Compare fares' }));
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Start a new goal in the conversation.',
  );
  expect(screen.getByText('Paused', { exact: true })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Reload work' })).toBeTruthy();
});

test('a 503 keeps the refusal and Reload work until the selected workspace reloads', async () => {
  const item = { ...raw, id: 'stale-resume', status: 'paused' };
  const state = snapshot({ work: [item] });
  const next = snapshot({ work: [{ ...item, revision: 8 }] });
  let failRead = true;
  const { calls } = stubFetch((path) => {
    if (path === '/api/v1/workspace?chat=here')
      return failRead ? v1Error('Workspace unavailable.', 503) : next;
    return v1Error('This work changed.', 409);
  });
  const refresh = (chatId?: string) => refreshState(view.client, chatId);
  const view = renderWorkspace(<WorkTab bot={bot} />, workspaceValue(state, { refresh }));
  view.client.setQueryDefaults(stateKey('here'), {
    queryFn: ({ signal }) => fetchState('here', signal),
  });
  view.client.setQueryData(stateKey('here'), state);

  fireEvent.click(screen.getByRole('button', { name: 'Resume Compare fares' }));
  expect((await screen.findByRole('alert')).textContent).toBe('This work changed.');
  const reload = screen.getByRole('button', { name: 'Reload work' });
  fireEvent.click(reload);
  expect(await screen.findByText('Could not reload work. Try Reload work again.')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toBe('This work changed.');
  expect(screen.getByRole('button', { name: 'Reload work' })).toBe(reload);
  const retry = screen.getByRole('button', { name: 'Retry resume Compare fares' });
  expect(retry.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(retry);
  expect(calls.filter((call) => call.path.endsWith('/resume'))).toHaveLength(1);

  failRead = false;
  fireEvent.click(reload);
  await screen.findByRole('button', { name: 'Resume Compare fares' });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByText('Could not reload work. Try Reload work again.')).toBeNull();
  expect(view.client.getQueryData(stateKey('here'))).toMatchObject({ work: [{ revision: 8 }] });
});

test('nonowners and old snapshots have no controls, while server Paused overrides a working goal', () => {
  renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(
      snapshot({
        work: [
          { ...raw, id: 'shared', canControl: false, status: 'paused' },
          { ...raw, id: 'old', canControl: undefined },
          { ...raw, id: 'ended', goal: { ...raw.goal, state: 'ended' } },
        ],
      }),
    ),
  );
  expect(
    within(screen.getByRole('region', { name: /^Open work/ }))
      .queryAllByRole('button')
      .filter((button) => button.textContent !== 'Details'),
  ).toHaveLength(0);
  expect(screen.getByText('Paused', { exact: true })).toBeTruthy();
});

test('a double click on Pause cannot become Resume when the first response arrives', async () => {
  const { calls } = stubFetch(() => ({
    item: { ...raw, id: 'double-pause', status: 'paused', revision: 8 },
  }));
  renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(snapshot({ work: [{ ...raw, id: 'double-pause' }] })),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Pause Compare fares' }), { detail: 1 });
  await screen.findByRole('button', { name: 'Resume Compare fares' });
  fireEvent.click(screen.getByRole('button', { name: 'Resume Compare fares' }), { detail: 2 });
  await waitFor(() =>
    expect(calls.filter((call) => call.path.includes('/work-items/'))).toHaveLength(1),
  );
});

test('a confirmed receipt cannot restore controls after the current snapshot removes ownership', async () => {
  stubFetch(() => ({ item: { ...raw, id: 'owner-changed', status: 'paused', revision: 8 } }));
  const view = renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(snapshot({ work: [{ ...raw, id: 'owner-changed' }] })),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Pause Compare fares' }));
  await screen.findByRole('button', { name: 'Resume Compare fares' });
  view.rerenderWith(
    workspaceValue(
      snapshot({
        work: [{ ...raw, id: 'owner-changed', status: 'paused', revision: 8, canControl: false }],
      }),
    ),
  );
  expect(
    within(screen.getByRole('region', { name: /^Open work/ }))
      .queryAllByRole('button')
      .filter((button) => button.textContent !== 'Details'),
  ).toHaveLength(0);
});

test('a 409 refusal survives switching bots while Reload work fails with 503', async () => {
  const item = { ...raw, id: 'switch-refused-resume', status: 'paused' };
  const state = snapshot({ work: [item] });
  let releaseReload!: (response: Response) => void;
  const { calls } = stubFetch((path) => {
    if (path === '/api/v1/workspace?chat=here') {
      return new Promise<Response>((resolve) => {
        releaseReload = resolve;
      });
    }
    return v1Error('This work changed.', 409);
  });
  let view = renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(state, { refresh: (chatId) => refreshState(view.client, chatId) }),
  );
  view.client.setQueryDefaults(stateKey('here'), {
    queryFn: ({ signal }) => fetchState('here', signal),
  });
  view.client.setQueryData(stateKey('here'), state);

  fireEvent.click(screen.getByRole('button', { name: 'Resume Compare fares' }));
  expect((await screen.findByRole('alert')).textContent).toBe('This work changed.');
  fireEvent.click(screen.getByRole('button', { name: 'Reload work' }));
  await waitFor(() => expect(releaseReload).toBeTypeOf('function'));
  view.unmount();
  await act(async () => releaseReload(v1Error('Workspace unavailable.', 503)));

  view = renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(state, { refresh: (chatId) => refreshState(view.client, chatId) }),
  );
  const retry = screen.getByRole('button', { name: 'Retry resume Compare fares' });
  expect(retry.getAttribute('aria-disabled')).toBe('true');
  expect(screen.getByRole('button', { name: 'Reload work' })).toBeTruthy();
  fireEvent.click(retry);
  expect(calls.filter((call) => call.path.endsWith('/resume'))).toHaveLength(1);
});

test('a confirmed Pause whose workspace reload returns 503 offers Reload work that retries only the read', async () => {
  const item = { ...raw, id: 'confirmed-refresh-fail', status: 'open' };
  const pausedItem = { ...item, status: 'paused', revision: 8 };
  const state = snapshot({ work: [item] });
  const next = snapshot({ work: [pausedItem] });
  let failRead = true;
  const { calls } = stubFetch((path) => {
    if (path === '/api/v1/workspace?chat=here')
      return failRead ? v1Error('Workspace unavailable.', 503) : next;
    return { item: pausedItem };
  });
  const refresh = (chatId?: string) => refreshState(view.client, chatId);
  const view = renderWorkspace(<WorkTab bot={bot} />, workspaceValue(state, { refresh }));
  view.client.setQueryDefaults(stateKey('here'), {
    queryFn: ({ signal }) => fetchState('here', signal),
  });
  view.client.setQueryData(stateKey('here'), state);

  fireEvent.click(screen.getByRole('button', { name: 'Pause Compare fares' }));
  expect(
    await screen.findByText(
      'The server confirmed the change. Reload to update the rest of the workspace.',
    ),
  ).toBeTruthy();
  const reload = screen.getByRole('button', { name: 'Reload work' });

  failRead = false;
  fireEvent.click(reload);
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Reload work' })).toBeNull());
  expect(calls.filter((call) => call.path.endsWith('/pause'))).toHaveLength(1);
  expect(calls.filter((call) => call.path === '/api/v1/workspace?chat=here')).toHaveLength(2);
});

test('retrying Pause after switching bots still shows Reload work if the workspace read returns 503', async () => {
  const item = { ...raw, id: 'switch-retry-refresh-fail', status: 'open' };
  const pausedItem = { ...item, status: 'paused', revision: 8 };
  const state = snapshot({ work: [item] });
  const next = snapshot({ work: [pausedItem] });
  let pauseCalls = 0;
  let failRead = true;
  const { calls } = stubFetch((path) => {
    if (path === '/api/v1/workspace?chat=here')
      return failRead ? v1Error('Workspace unavailable.', 503) : next;
    if (++pauseCalls === 1) throw new Error('Lost response');
    return { item: pausedItem };
  });
  let view = renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(state, { refresh: (chatId) => refreshState(view.client, chatId) }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Pause Compare fares' }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  view.unmount();

  view = renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(state, { refresh: (chatId) => refreshState(view.client, chatId) }),
  );
  view.client.setQueryDefaults(stateKey('here'), {
    queryFn: ({ signal }) => fetchState('here', signal),
  });
  view.client.setQueryData(stateKey('here'), state);

  fireEvent.click(screen.getByRole('button', { name: 'Retry pause Compare fares' }));
  const reload = await screen.findByRole('button', { name: 'Reload work' });
  const pauses = calls.filter((call) => call.path.endsWith('/pause'));
  expect(pauses).toHaveLength(2);
  expect(pauses[0]!.body).toEqual(pauses[1]!.body);

  failRead = false;
  fireEvent.click(reload);
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Reload work' })).toBeNull());
  expect(calls.filter((call) => call.path.endsWith('/pause'))).toHaveLength(2);
});

test('a confirmed Pause receipt survives switching bots while the response resolves and refresh returns 503', async () => {
  const item = { ...raw, id: 'confirmed-away-pause', status: 'open', revision: 1 };
  const pausedItem = { ...item, status: 'paused', revision: 3 };
  const state = snapshot({ work: [item] });
  let resolvePause!: (value: unknown) => void;
  stubFetch((path) => {
    if (path === '/api/v1/workspace?chat=here') return v1Error('Workspace unavailable.', 503);
    return new Promise((resolve) => {
      resolvePause = resolve;
    });
  });
  let view = renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(state, { refresh: (chatId) => refreshState(view.client, chatId) }),
  );
  view.client.setQueryDefaults(stateKey('here'), {
    queryFn: ({ signal }) => fetchState('here', signal),
  });
  view.client.setQueryData(stateKey('here'), state);

  fireEvent.click(screen.getByRole('button', { name: 'Pause Compare fares' }));
  await waitFor(() => expect(resolvePause).toBeTypeOf('function'));
  view.unmount();

  await act(async () => resolvePause({ item: pausedItem }));

  view = renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(state, { refresh: (chatId) => refreshState(view.client, chatId) }),
  );
  expect(screen.getByText('Paused', { exact: true })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Resume Compare fares' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Pause Compare fares' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Reload work' })).toBeTruthy();
  view.unmount();

  const secondChatView = renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(state, { chatId: 'other-private-chat' }),
  );
  expect(screen.getByText('Paused', { exact: true })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Resume Compare fares' })).toBeTruthy();
  secondChatView.unmount();

  renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(
      snapshot({
        work: [
          {
            ...pausedItem,
            status: 'pausing',
            pauseProblem: 'Could not reach host.',
          },
        ],
      }),
    ),
  );
  expect(screen.getByText('Could not reach host.')).toBeTruthy();
});

test('Reload work in one chat keeps a shared confirmed receipt for a stale second chat, and an older response cannot overwrite a newer receipt', async () => {
  const item = { ...raw, id: 'shared-monotonic-pause', status: 'open', revision: 7 };
  const rev8 = { ...item, status: 'paused', revision: 8 };
  const rev9 = { ...item, status: 'open', revision: 9 };
  const staleState = snapshot({ work: [item] });
  const rev8State = snapshot({ work: [rev8] });
  let failReloadA = true;
  let resolveSlowPause!: (value: unknown) => void;
  let callIndex = 0;
  stubFetch((path) => {
    if (path === '/api/v1/workspace?chat=chat-a')
      return failReloadA ? v1Error('Workspace unavailable.', 503) : rev8State;
    if (path === '/api/v1/workspace?chat=chat-b') return v1Error('Workspace unavailable.', 503);
    callIndex++;
    if (callIndex === 1) return { item: rev8 };
    if (callIndex === 2)
      return new Promise((resolve) => {
        resolveSlowPause = resolve;
      });
    return { item: rev9 };
  });

  const viewA = renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(staleState, {
      chatId: 'chat-a',
      refresh: (chatId) => refreshState(viewA.client, chatId),
    }),
  );
  viewA.client.setQueryDefaults(stateKey('chat-a'), {
    queryFn: ({ signal }) => fetchState('chat-a', signal),
  });
  viewA.client.setQueryData(stateKey('chat-a'), staleState);

  fireEvent.click(screen.getByRole('button', { name: 'Pause Compare fares' }));
  await screen.findByRole('button', { name: 'Reload work' });

  failReloadA = false;
  fireEvent.click(screen.getByRole('button', { name: 'Reload work' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Reload work' })).toBeNull());
  viewA.unmount();

  const viewB = renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(staleState, { chatId: 'chat-b' }),
  );
  expect(screen.getByRole('button', { name: 'Resume Compare fares' })).toBeTruthy();
  viewB.unmount();

  const slowA = renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(staleState, { chatId: 'chat-a' }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Resume Compare fares' }));
  await waitFor(() => expect(resolveSlowPause).toBeTypeOf('function'));
  slowA.unmount();

  renderWorkspace(<WorkTab bot={bot} />, workspaceValue(rev8State, { chatId: 'chat-b' }));
  fireEvent.click(screen.getByRole('button', { name: 'Resume Compare fares' }));
  await screen.findByRole('button', { name: 'Pause Compare fares' });

  await act(async () => resolveSlowPause({ item: rev8 }));
  expect(screen.getByRole('button', { name: 'Pause Compare fares' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Resume Compare fares' })).toBeNull();
});

test('a fresher workspace read in chat A updates the shared revision seen by a stale chat B', () => {
  const stale = { ...raw, id: 'fresh-read-shared', status: 'open', revision: 1 };
  const externalRev4 = { ...stale, status: 'open', revision: 4 };
  const viewA = renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(snapshot({ work: [externalRev4] }), { chatId: 'chat-a' }),
  );
  viewA.unmount();

  const { calls } = stubFetch(() => ({ item: { ...externalRev4, status: 'paused', revision: 5 } }));
  renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(snapshot({ work: [stale] }), { chatId: 'chat-b' }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Pause Compare fares' }));
  const pause = calls.find((call) => call.path.endsWith('/pause'));
  expect(pause?.body).toEqual({ operationId: expect.any(String), expectedRevision: 4 });
});

test('an older equal-revision read without pauseProblem cannot clear a known pauseProblem across chats', () => {
  const rev1 = { ...raw, id: 'shared-pause-warning', status: 'open', revision: 1 };
  const rev2WithWarning = {
    ...rev1,
    status: 'pausing',
    revision: 2,
    pauseProblem: 'Still stopping on remote host.',
  };
  const rev2WithoutWarning = { ...rev1, status: 'pausing', revision: 2, pauseProblem: null };

  const viewA = renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(snapshot({ work: [rev2WithWarning] }), { chatId: 'chat-a' }),
  );
  expect(screen.getByText('Still stopping on remote host.')).toBeTruthy();
  viewA.unmount();

  const viewB = renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(snapshot({ work: [rev2WithoutWarning] }), { chatId: 'chat-b' }),
  );
  expect(screen.getByText('Still stopping on remote host.')).toBeTruthy();
  viewB.unmount();

  renderWorkspace(
    <WorkTab bot={bot} />,
    workspaceValue(snapshot({ work: [rev1] }), { chatId: 'chat-b' }),
  );
  expect(screen.getByText('Still stopping on remote host.')).toBeTruthy();
});

test('a change that could not be confirmed can be cleared by reloading the work', async () => {
  stubFetch(() => {
    throw new Error('Lost response');
  });
  const state = snapshot({ work: [{ ...raw, id: 'unconfirmed-pause' }] });
  renderWorkspace(<WorkTab bot={bot} />, workspaceValue(state));
  fireEvent.click(screen.getByRole('button', { name: 'Pause Compare fares' }));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: 'Reload work' }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(screen.getByRole('button', { name: 'Pause Compare fares' })).toBeTruthy();
});
