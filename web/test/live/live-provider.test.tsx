import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { forwardRef, useImperativeHandle } from 'react';
import { BACKOFF_MS, LiveProvider } from '@/live/live';
import { useLive } from '@/live/live-status';
import { useWorkspaceState } from '@/live/state';
import { Face } from '@/workspace-context';
import { WorkspaceContext } from '@/workspace-context';
import { ToastProvider } from '@/components/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ApprovalCard } from '@/chat/cards/ApprovalCards';
import type { BotFaceEngineHandle, BotFaceEngineProps } from '@/faces/engine/BotFaceEngine';
import { snapshot, workspaceValue } from '../workspace/harness';
import { liveEvent } from './live-event';

vi.mock('@/faces/engine/BotFaceEngine', () => ({
  BotFaceEngine: forwardRef<BotFaceEngineHandle, BotFaceEngineProps>(function Stub(props, ref) {
    useImperativeHandle(
      ref,
      () => ({ blink: vi.fn(), spin: vi.fn(), setExpression: vi.fn(), play: vi.fn() }),
      [],
    );
    return <svg data-state={props.state} data-paused={String(!!props.paused)} />;
  }),
}));

class FakeEventSource {
  static all: FakeEventSource[] = [];
  readyState = 0;
  closed = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  listeners = new Map<string, ((event: MessageEvent) => void)[]>();
  constructor(readonly url: string) {
    FakeEventSource.all.push(this);
  }
  addEventListener(type: string, fn: (event: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  fail() {
    this.onerror?.();
  }
  emit(type: string, data: unknown) {
    for (const fn of this.listeners.get(type) ?? [])
      fn(new MessageEvent(type, { data: liveEvent(type, data as Record<string, unknown>) }));
  }
  static last() {
    return FakeEventSource.all.at(-1)!;
  }
}

let eventsStatus: number | 'offline' = 200;
let stateCalls = 0;
let otherCalls: string[] = [];
let readCursor: string | undefined;
let serverCursor: string | undefined;
beforeEach(() => {
  readCursor = undefined;
  serverCursor = undefined;
  vi.useFakeTimers();
  FakeEventSource.all = [];
  eventsStatus = 200;
  stateCalls = 0;
  otherCalls = [];
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      if (path !== '/api/v1/events') otherCalls.push(path);
      if (path === '/api/v1/events') {
        if (eventsStatus === 'offline') throw new TypeError('Failed to fetch');
        return new Response('', { status: eventsStatus });
      }
      if (path.startsWith('/api/v1/workspace')) {
        stateCalls++;
        return new Response(JSON.stringify({ data: snapshot({ activityCursor: readCursor }) }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (path === '/api/v1/capabilities')
        return new Response(JSON.stringify({ data: {}, meta: { cursor: serverCursor } }));
      return new Response('{}', { status: 200 });
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Probe() {
  const live = useLive();
  useWorkspaceState('here');
  return (
    <span data-testid="status" data-catching-up={live.catchingUp}>
      {live.status}
    </span>
  );
}

function mount(onSignedOut = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const value = workspaceValue(snapshot());
  const view = render(
    <QueryClientProvider client={client}>
      <LiveProvider enabled onSignedOut={onSignedOut}>
        <WorkspaceContext.Provider value={value}>
          <Probe />
          <Face botId="bot" size={32} />
        </WorkspaceContext.Provider>
      </LiveProvider>
    </QueryClientProvider>,
  );
  return {
    ...view,
    client,
    invalidate,
    onSignedOut,
    status: () => screen.getByTestId('status').textContent,
  };
}
const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });

test('the first open re-reads the account only when an event may have passed before the stream', async () => {
  for (const [server, rereads] of [
    ['9', false],
    ['10', true],
  ] as const) {
    readCursor = '9';
    serverCursor = server;
    const view = mount();
    await settle();
    const before = stateCalls;
    act(() => FakeEventSource.last().open());
    await advance(100);
    expect(stateCalls > before).toBe(rereads);
    view.unmount();
  }
});

test('a signed-out stream goes to sign-in instead of retrying', async () => {
  const view = mount();
  await settle();
  act(() => FakeEventSource.last().open());
  eventsStatus = 401;
  act(() => FakeEventSource.last().fail());
  await settle();
  expect(view.onSignedOut).toHaveBeenCalledTimes(1);
  await advance(30_000);
  expect(FakeEventSource.all).toHaveLength(1);
});

test('a card waits while the stream is down, sends nothing, and comes back after the reopen’s snapshot lands', async () => {
  const approval = {
    id: 'a1',
    jobId: 'job-1',
    workerId: 'w',
    fingerprint: 'fp',
    status: 'pending',
    created: 1,
    review: { decision: 'ask', reason: 'Checked', flagged: [], command: null, level: 'full' },
    updated: 1,
    payload: {
      engine: 'codex',
      kind: 'command',
      workspaceId: 'scratch',
      details: { reason: 'Write the file' },
      sessionId: 's',
      deadline: 1893492000000,
    },
  };
  const state = snapshot({
    workers: [{ id: 'w', name: 'Mac', online: true }],
    approvals: [approval],
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <LiveProvider enabled onSignedOut={vi.fn()}>
        <TooltipProvider>
          <ToastProvider>
            <WorkspaceContext.Provider value={workspaceValue(state)}>
              <Probe />
              <ApprovalCard approval={state.approvals[0]!} />
            </WorkspaceContext.Provider>
          </ToastProvider>
        </TooltipProvider>
      </LiveProvider>
    </QueryClientProvider>,
  );
  await settle();
  act(() => FakeEventSource.last().open());
  await settle();
  const allow = () => screen.getByRole('button', { name: 'Run once' }) as HTMLButtonElement;
  expect(allow().disabled).toBe(false);

  eventsStatus = 'offline';
  act(() => FakeEventSource.last().fail());
  await settle();
  expect(allow().disabled).toBe(true);
  expect(allow().title).toBe('Reconnecting…');
  expect(screen.getAllByRole('status').map((s) => s.textContent)).toContain(
    'Reconnecting… You can decide once Botroom is back.',
  );
  otherCalls = [];
  const card = document.getElementById('approval-a1')!;
  act(() => {
    card.focus();
    card.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
  });
  fireEvent.click(allow());
  await advance(BACKOFF_MS[0] - 1);
  expect(otherCalls).toEqual([]);

  const snapshots: (() => void)[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string) =>
      path.startsWith('/api/v1/workspace')
        ? new Promise<Response>((resolve) => {
            snapshots.push(() =>
              resolve(
                new Response(JSON.stringify({ data: state }), {
                  status: 200,
                  headers: { 'Content-Type': 'application/json' },
                }),
              ),
            );
          })
        : Promise.resolve(new Response('{}', { status: 200 })),
    ),
  );
  eventsStatus = 200;
  await advance(1);
  act(() => FakeEventSource.last().open());
  await settle();
  expect(screen.queryByText('Reconnecting…')).toBeNull();
  expect(allow().disabled).toBe(true);
  expect(snapshots).toHaveLength(1);
  act(() => FakeEventSource.last().fail());
  await settle();
  expect(screen.getByTestId('status').textContent).toBe('down');
  await act(async () => {
    snapshots[0]!();
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(screen.getByTestId('status').dataset.catchingUp).toBe('true');
  expect(screen.getByTestId('status').textContent).toBe('down');
  expect(allow().disabled).toBe(true);
  await advance(BACKOFF_MS[0]);
  act(() => FakeEventSource.last().open());
  await settle();
  expect(screen.getByTestId('status').textContent).toBe('live');
  expect(allow().disabled).toBe(true);
  expect(snapshots).toHaveLength(2);
  await act(async () => {
    snapshots[1]!();
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(allow().disabled).toBe(false);
  expect(document.querySelector('[data-held]')).toBeNull();
});
