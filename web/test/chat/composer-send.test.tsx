import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useState } from 'react';
import { Composer } from '@/chat/Composer';
import { carried, dropAccepted } from '@/chat/composer-send-state';
import { composerKey, drafts } from '@/data/drafts';
import { LiveContext, type LiveStatus } from '@/live/live-status';
import { WorkspaceContext, type Sending } from '@/workspace-context';
import { RunStop, RunStopReceipt } from '../../../contracts/schemas/decisions.ts';
import {
  acceptedSend,
  CHAT,
  isSend,
  renderInRouter,
  snapshot,
  stubFetch,
  v1Error,
  workspaceValue,
} from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  drafts.clear();
  carried.clear();
  dropAccepted('here');
});

const PROBLEM = 'Couldn’t send. Your message is still here.';
const field = () => screen.getByLabelText<HTMLTextAreaElement>('Message Researcher');
const state = () => snapshot({ chats: [CHAT, { ...CHAT, id: 'elsewhere', title: 'Other' }] });
const sendHeld = () => {
  fireEvent.change(field(), { target: { value: 'Plant the beans' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
};

test.each([null, 'here'])(
  'the composer waits for a real conversation read (%s)',
  async (chatId) => {
    const { calls } = stubFetch((path, body) => (isSend(path) ? acceptedSend(path, body) : {}));
    const view = await renderInRouter(
      <Composer />,
      workspaceValue(state(), { chatId, loadingChat: true, settled: false }),
    );
    expect(screen.queryByRole('textbox', { name: 'Message Researcher' })).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Opening conversation…');

    view.update(workspaceValue(state()));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('textbox', { name: 'Message Researcher' }),
      ),
    );
    sendHeld();
    await waitFor(() => expect(calls.filter((call) => isSend(call.path))).toHaveLength(1));
    expect(calls.find((call) => isSend(call.path))?.path).toBe('/api/v1/chats/here/messages');
  },
);

test('a send receipt releases the composer before the workspace refresh returns', async () => {
  const { posts } = stubFetch((path, body) => (isSend(path) ? acceptedSend(path, body) : {}));
  let releaseRefresh!: () => void;
  const heldRefresh = new Promise<void>((resolve) => {
    releaseRefresh = resolve;
  });
  const refresh = vi.fn(() => heldRefresh);
  const value = workspaceValue(state(), { refresh });

  function LiveComposer() {
    const [sending, setSending] = useState<Sending | null>(null);
    return (
      <WorkspaceContext.Provider value={{ ...value, sending, setSending }}>
        <Composer />
      </WorkspaceContext.Provider>
    );
  }

  await renderInRouter(<LiveComposer />, value);
  try {
    sendHeld();
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    fireEvent.change(field(), { target: { value: 'Water the beans' } });
    const send = screen.getByRole<HTMLButtonElement>('button', { name: 'Send' });
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    await waitFor(() => expect(posts().filter((call) => isSend(call.path))).toHaveLength(2));
  } finally {
    await act(async () => releaseRefresh());
  }
});

test('a first message stays visible while the new conversation is read', async () => {
  stubFetch((path, body) => (isSend(path) ? acceptedSend(path, body) : {}));
  const setSending = vi.fn();
  let releaseRefresh!: () => void;
  const refresh = vi.fn(() => new Promise<void>((resolve) => (releaseRefresh = resolve)));
  await renderInRouter(
    <Composer />,
    workspaceValue(state(), { chatId: null, openDesk: async () => 'here', refresh, setSending }),
  );
  try {
    sendHeld();
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(setSending.mock.lastCall?.[0]).toMatchObject({
      chatId: 'here',
      text: 'Plant the beans',
    });
  } finally {
    await act(async () => releaseRefresh?.());
  }
  expect(setSending.mock.lastCall?.[0]).toBeNull();
});

test('Stop shows a pending state and retries an uncertain response under the same identity', async () => {
  let refuse!: (response: Response) => void;
  const { posts } = stubFetch((path, body) => {
    if (!path.endsWith('/stop')) return {};
    return new Promise<Response | ReturnType<typeof RunStopReceipt.parse>>((resolve) => {
      refuse = resolve;
      if (posts().filter((call) => call.path.endsWith('/stop')).length > 1)
        resolve({
          operation: 'run.stop',
          runId: 'run-1',
          operationId: RunStop.parse(body).operationId,
          status: 'cancellation_requested',
        });
    });
  });
  const value = workspaceValue(snapshot({ chats: [{ ...CHAT, busy: true }] }));
  const view = await renderInRouter(<Composer />, value);
  const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Stop working' });
  fireEvent.click(button);
  await waitFor(() =>
    expect(posts().filter((call) => call.path.endsWith('/stop'))).toHaveLength(1),
  );
  expect(button.textContent).toBe('Stopping…');
  expect(button.disabled).toBe(true);
  fireEvent.click(button);
  await act(async () => refuse(v1Error('Stop could not be requested.', 503, 'unavailable')));
  await waitFor(() => expect(value.refresh).toHaveBeenCalledTimes(1));
  const first = RunStop.parse(posts().find((call) => call.path.endsWith('/stop'))?.body);
  const stopped = { ...CHAT, busy: false, lastRunStatus: 'cancelled' };
  const refetched = workspaceValue(
    snapshot({
      chats: [{ ...stopped, stopRetry: { runId: 'run-1', operationId: first.operationId } }],
    }),
    { refresh: value.refresh },
  );
  view.update(refetched);
  expect(screen.getByRole('alert').textContent).toBe('Stop could not be requested.');
  fireEvent.click(screen.getByRole('button', { name: 'Try Stop again' }));
  await waitFor(() => expect(value.refresh).toHaveBeenCalledTimes(2));
  const stops = posts().filter((call) => call.path.endsWith('/stop'));
  expect(stops).toHaveLength(2);
  expect(stops[1]?.path).toBe('/api/v1/runs/run-1/stop');
  expect(stops[1]?.body).toEqual(stops[0]?.body);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('button', { name: /Stop/ })).toBeNull();
  view.update(workspaceValue(snapshot({ chats: [stopped] }), { refresh: value.refresh }));
  expect(screen.queryByRole('button', { name: /Stop/ })).toBeNull();
});

test('a reopened conversation offers the unfinished Stop under its saved identity', async () => {
  const { posts } = stubFetch((path, body) =>
    path.endsWith('/stop')
      ? {
          operation: 'run.stop',
          runId: 'run-1',
          operationId: RunStop.parse(body).operationId,
          status: 'cancellation_requested',
        }
      : {},
  );
  const operationId = '3d7c1a52-90a1-4d55-8a0e-6f1f3c7b2e10';
  const expectedRevision = 17;
  const stopped = { ...CHAT, busy: false, lastRunStatus: 'cancelled' };
  const value = workspaceValue(
    snapshot({
      chats: [{ ...stopped, stopRetry: { runId: 'run-1', operationId, expectedRevision } }],
    }),
  );
  await renderInRouter(<Composer />, value);
  expect(screen.getByRole('alert').textContent).toBe('Stop didn’t finish.');
  fireEvent.click(screen.getByRole('button', { name: 'Try Stop again' }));
  await waitFor(() => expect(value.refresh).toHaveBeenCalledTimes(1));
  const stops = posts().filter((call) => call.path.endsWith('/stop'));
  expect(stops.map((call) => [call.path, RunStop.parse(call.body)])).toEqual([
    ['/api/v1/runs/run-1/stop', { operationId, expectedRevision }],
  ]);
});

test('a pending Stop receipt leaves the server retry available under the same identity', async () => {
  const operationId = '3d7c1a52-90a1-4d55-8a0e-6f1f3c7b2e10';
  const expectedRevision = 17;
  const retry = { runId: 'run-1', operationId, expectedRevision };
  const stopped = { ...CHAT, busy: false, lastRunStatus: 'cancelled' };
  const { posts } = stubFetch((path, body) => {
    if (!path.endsWith('/stop')) return {};
    return {
      operation: 'run.stop',
      runId: 'run-1',
      operationId: RunStop.parse(body).operationId,
      status:
        posts().filter((call) => call.path.endsWith('/stop')).length === 1
          ? 'pending'
          : 'already_terminal',
    };
  });
  const value = workspaceValue(snapshot({ chats: [{ ...stopped, stopRetry: retry }] }));
  const view = await renderInRouter(<Composer />, value);
  fireEvent.click(screen.getByRole('button', { name: 'Try Stop again' }));
  expect(await screen.findByRole('button', { name: 'Try Stop again' })).toBeTruthy();
  view.update(workspaceValue(snapshot({ chats: [{ ...stopped, stopRetry: retry }] })));
  fireEvent.click(screen.getByRole('button', { name: 'Try Stop again' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Try Stop again' })).toBeNull());
  expect(
    posts()
      .filter((call) => call.path.endsWith('/stop'))
      .map((call) => call.body),
  ).toEqual([
    { operationId, expectedRevision },
    { operationId, expectedRevision },
  ]);
});

test('an unfinished Stop for a replaced run is not offered', async () => {
  stubFetch();
  const operationId = '3d7c1a52-90a1-4d55-8a0e-6f1f3c7b2e10';
  await renderInRouter(
    <Composer />,
    workspaceValue(
      snapshot({
        chats: [
          {
            ...CHAT,
            lastRunId: 'run-2',
            lastRunStatus: 'completed',
            stopRetry: { runId: 'run-1', operationId },
          },
        ],
      }),
    ),
  );
  expect(screen.queryByRole('button', { name: /Stop/ })).toBeNull();
});

test('a first send that fails after the composer is gone returns its words, its problem and its retry to the opened conversation only', async () => {
  let fail!: (response: Response) => void;
  let attempts = 0;
  const { calls } = stubFetch((path, body) => {
    if (!isSend(path)) return {};
    return ++attempts === 1
      ? new Promise<Response>((resolve) => {
          fail = resolve;
        })
      : acceptedSend(path, body);
  });
  const first = await renderInRouter(
    <Composer />,
    workspaceValue(state(), { chatId: null, openDesk: vi.fn(async () => 'here') }),
  );
  sendHeld();
  await waitFor(() => expect(attempts).toBe(1));
  first.unmount();
  await act(async () => fail(v1Error('Internal error.', 500, 'internal')));
  await waitFor(() => expect(drafts.get(composerKey('here'))).toBe('Plant the beans'));

  const other = await renderInRouter(
    <Composer />,
    workspaceValue(state(), { chatId: 'elsewhere' }),
  );
  expect(screen.queryByText(PROBLEM)).toBeNull();
  expect(field().value).toBe('');
  other.unmount();

  await renderInRouter(<Composer />, workspaceValue(state()));
  expect(await screen.findByText(PROBLEM)).toBeTruthy();
  expect(field().value).toBe('Plant the beans');
  fireEvent.click(screen.getByRole('button', { name: 'Send again' }));
  await waitFor(() => expect(field().value).toBe(''));
  expect(screen.queryByText(PROBLEM)).toBeNull();
  const sends = calls.filter((call) => isSend(call.path));
  expect(sends.map((call) => call.path)).toEqual(Array(2).fill('/api/v1/chats/here/messages'));
  expect(sends[1]!.body).toEqual(sends[0]!.body);
});

test('a conversation that fails to open after the composer is gone leaves the words in the bot’s own box and blames no conversation', async () => {
  let refuse!: (reason: Error) => void;
  const { calls } = stubFetch();
  const openDesk = vi.fn(
    () =>
      new Promise<string>((_resolve, reject) => {
        refuse = reject;
      }),
  );
  const first = await renderInRouter(
    <Composer />,
    workspaceValue(state(), { chatId: null, openDesk }),
  );
  sendHeld();
  await waitFor(() => expect(openDesk).toHaveBeenCalledWith('bot'));
  first.unmount();
  await act(async () => refuse(new Error('Could not open it.')));

  const here = await renderInRouter(<Composer />, workspaceValue(state()));
  expect(field().value).toBe('');
  expect(screen.queryByText('Could not open it.')).toBeNull();
  here.unmount();
  await renderInRouter(<Composer />, workspaceValue(state(), { chatId: null }));
  expect(field().value).toBe('Plant the beans');
  expect(calls.filter((call) => isSend(call.path))).toEqual([]);
});

test('a confirmed first Stop hides immediately even when refresh fails so no second operation is sent', async () => {
  const { posts } = stubFetch((path, body) => {
    if (!path.endsWith('/stop')) return {};
    return {
      operation: 'run.stop',
      runId: 'run-1',
      operationId: RunStop.parse(body).operationId,
      status: 'cancellation_requested',
    };
  });
  const refresh = vi.fn(async () => {
    throw new Error('Refresh failed');
  });
  const value = workspaceValue(snapshot({ chats: [{ ...CHAT, busy: true }] }), { refresh });
  await renderInRouter(<Composer />, value);
  const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Stop working' });
  fireEvent.click(button);
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('button', { name: /Stop/ })).toBeNull();
  expect(posts().filter((call) => call.path.endsWith('/stop'))).toHaveLength(1);
});

function connection() {
  let apply!: (status: LiveStatus) => void;
  function Connected() {
    const [status, set] = useState<LiveStatus>('down');
    apply = set;
    return (
      <LiveContext.Provider
        value={{
          status,
          retryAt: null,
          retryNow: () => {},
          offline: false,
          catchingUp: false,
        }}
      >
        <Composer />
      </LiveContext.Provider>
    );
  }
  return { Connected, setStatus: (status: LiveStatus) => apply(status) };
}

test.each([
  ['landed', '', null],
  ['not landed', 'Plant the beans', /didn’t go through\. It’s still here to send/],
])(
  'back online, a send with no answer is checked by itself and never sent twice: %s',
  async (fate, left, notice) => {
    const { calls } = stubFetch((path) => {
      if (isSend(path)) throw new TypeError('network down');
      if (!path.startsWith('/api/v1/operations/')) return {};
      if (fate !== 'landed') return v1Error('Not found', 404, 'not_found');
      const operationId = decodeURIComponent(path.slice('/api/v1/operations/'.length));
      return { data: acceptedSend('/api/v1/chats/here/messages', { operationId }) };
    });
    const checks = () => calls.filter((call) => call.path.startsWith('/api/v1/operations/'));
    const { Connected, setStatus } = connection();
    await renderInRouter(<Connected />, workspaceValue(state()));
    sendHeld();
    expect(
      await screen.findByText(/Can’t reach Botroom\. Your message is still here/),
    ).toBeTruthy();
    expect(checks()).toHaveLength(0);
    await act(async () => setStatus('live'));
    await waitFor(() => expect(checks().length).toBeGreaterThan(0));
    await waitFor(() => expect(field().value).toBe(left));
    if (notice) expect(await screen.findByText(notice)).toBeTruthy();
    expect(screen.queryByText(/Can’t reach Botroom/)).toBeNull();
    expect(calls.filter((call) => isSend(call.path))).toHaveLength(1);
  },
);

test('a send whose answer stays unknown keeps its notice and is checked again at the next reconnect', async () => {
  const { calls } = stubFetch((path) => {
    if (isSend(path)) throw new TypeError('network down');
    if (path.startsWith('/api/v1/operations/')) return v1Error('Busy', 503, 'unavailable');
    return {};
  });
  const checks = () => calls.filter((call) => call.path.startsWith('/api/v1/operations/')).length;
  const { Connected, setStatus } = connection();
  await renderInRouter(<Connected />, workspaceValue(state()));
  sendHeld();
  await screen.findByText(/Can’t reach Botroom/);
  await act(async () => setStatus('live'));
  expect(await screen.findByText(/may have gone through/)).toBeTruthy();
  const first = checks();
  await act(async () => setStatus('down'));
  await act(async () => setStatus('live'));
  await waitFor(() => expect(checks()).toBeGreaterThan(first));
  expect(await screen.findByText(/may have gone through/)).toBeTruthy();
  expect(calls.filter((call) => isSend(call.path))).toHaveLength(1);
});

test('while Botroom is out of reach, a lost send shows one notice and nothing that cannot work', async () => {
  stubFetch((path) => {
    if (isSend(path)) throw new TypeError('network down');
    return {};
  });
  const { Connected } = connection();
  await renderInRouter(<Connected />, workspaceValue(state()));
  sendHeld();
  expect(await screen.findByText(/Can’t reach Botroom/)).toBeTruthy();
  expect(screen.queryByText(/may have gone through/)).toBeNull();
  expect(screen.queryByRole('button', { name: /Check/ })).toBeNull();
  expect(field().value).toBe('Plant the beans');
});

test('a workspace that keeps refreshing does not restart the check on a lost send', async () => {
  let answer!: (value: unknown) => void;
  const { calls } = stubFetch((path) => {
    if (isSend(path)) throw new TypeError('network down');
    if (!path.startsWith('/api/v1/operations/')) return {};
    const operationId = decodeURIComponent(path.slice('/api/v1/operations/'.length));
    return new Promise((resolve) => {
      answer = () =>
        resolve({ data: acceptedSend('/api/v1/chats/here/messages', { operationId }) });
    });
  });
  const checks = () => calls.filter((call) => call.path.startsWith('/api/v1/operations/'));
  const { Connected, setStatus } = connection();
  const view = await renderInRouter(<Connected />, workspaceValue(state()));
  sendHeld();
  await screen.findByText(/Can’t reach Botroom/);
  await act(async () => setStatus('live'));
  expect(await screen.findByText(/Checking whether/)).toBeTruthy();
  const first = answer;
  for (let refresh = 0; refresh < 3; refresh++) view.update(workspaceValue(state()));
  await act(async () => first(null));
  await waitFor(() => expect(field().value).toBe(''));
  expect(screen.queryByText(/Checking whether/)).toBeNull();
  expect(checks()).toHaveLength(1);
});

test('an unfinished Stop can be dismissed and stays away when the conversation is opened again', async () => {
  const { posts } = stubFetch();
  const operationId = 'd7a4b6de-1d0c-4c0e-9f5f-6fd4b2b6c001';
  const stopped = { ...CHAT, busy: false, lastRunStatus: 'cancelled' };
  const value = workspaceValue(
    snapshot({
      chats: [{ ...stopped, stopRetry: { runId: 'run-1', operationId } }],
    }),
  );
  const view = await renderInRouter(<Composer />, value);
  const dismiss = screen.getByRole('button', { name: 'Dismiss Stop problem' });
  dismiss.focus();
  fireEvent.click(dismiss);
  expect(document.activeElement).toBe(field());
  expect(dismiss.closest('[inert]')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Stop/ })).toBeNull();
  view.unmount();
  await renderInRouter(<Composer />, value);
  expect(field()).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Stop/ })).toBeNull();
  expect(posts()).toHaveLength(0);
});

test('a send that failed can be dismissed, its words stay, and the next send works', async () => {
  let refused = true;
  const { calls } = stubFetch((path, body) => {
    if (!isSend(path)) return {};
    return refused ? v1Error('No space left.', 503, 'unavailable') : acceptedSend(path, body);
  });
  await renderInRouter(<Composer />, workspaceValue(state()));
  sendHeld();
  fireEvent.click(await screen.findByRole('button', { name: 'Dismiss this problem' }));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Send again' })).toBeNull();
  expect(field().value).toBe('Plant the beans');
  refused = false;
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(field().value).toBe(''));
  expect(calls.filter((call) => isSend(call.path))).toHaveLength(2);
});

test('deleting the words of a failed send takes its problem away', async () => {
  stubFetch((path) => (isSend(path) ? v1Error('No space left.', 503, 'unavailable') : {}));
  await renderInRouter(<Composer />, workspaceValue(state()));
  sendHeld();
  await screen.findByRole('button', { name: 'Send again' });
  fireEvent.change(field(), { target: { value: '' } });
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a send that may have gone through can be dismissed and is not asked about again', async () => {
  const { calls } = stubFetch((path) => {
    if (isSend(path)) throw new TypeError('network down');
    if (path.startsWith('/api/v1/operations/')) return v1Error('Busy', 503, 'unavailable');
    return {};
  });
  const checks = () => calls.filter((call) => call.path.startsWith('/api/v1/operations/')).length;
  const { Connected, setStatus } = connection();
  await renderInRouter(<Connected />, workspaceValue(state()));
  sendHeld();
  await screen.findByText(/Can’t reach Botroom/);
  await act(async () => setStatus('live'));
  await screen.findByText(/may have gone through/);
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss this notice' }));
  expect(screen.queryByText(/may have gone through/)).toBeNull();
  const before = checks();
  await act(async () => setStatus('down'));
  await act(async () => setStatus('live'));
  expect(screen.queryByText(/may have gone through/)).toBeNull();
  expect(checks()).toBe(before);
  expect(field().value).toBe('Plant the beans');
});
