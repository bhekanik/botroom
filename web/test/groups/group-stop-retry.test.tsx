import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { parseGroupTranscript } from '../../../contracts/client/group-client.ts';
import { RunStop } from '../../../contracts/schemas/decisions.ts';
import { composerBlocked } from '@/chat/ComposerBlocked';
import { Status } from '@/groups/GroupMessageItems';
import { groupKey } from '@/data';
import { parseState } from '@/data/schema';
import { BOT, renderWorkspace, stubFetch, v1Error, workspaceValue } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => vi.unstubAllGlobals());

const CHEF = { ...BOT, id: 'chef', name: 'Chef' };
const OPERATION = '3d7c1a52-90a1-4d55-8a0e-6f1f3c7b2e10';
const GROUP = {
  id: 'g1',
  name: 'Weekend',
  owner: 'Bhekani',
  mine: false,
  persistent: false,
  archived: false,
  created: 1,
  lastActivity: 1,
  revision: 1,
  people: [],
  bots: ['chef'],
  preview: '',
  unread: 0,
};
const transcript = (extra: Record<string, unknown>) =>
  parseGroupTranscript({
    group: { id: 'g1', name: 'Weekend', revision: 1 },
    items: [],
    status: [],
    queued: [],
    retry: [],
    stopRetry: [],
    readThrough: 0,
    ...extra,
  });
const working = (forYou: boolean) => ({
  botId: 'chef',
  chatId: 'c1',
  state: 'thinking',
  askerName: 'Naledi',
  forYou,
  ...(forYou ? { stopRunId: 'r1' } : {}),
});
const unfinished = { botId: 'chef', chatId: 'c1', runId: 'r1', operationId: OPERATION };
const accepted = (body: unknown) => ({
  operation: 'run.stop',
  runId: 'r1',
  operationId: RunStop.parse(body).operationId,
  status: 'cancellation_requested',
});
const stops = (posts: () => { path: string; body: unknown }[]) =>
  posts()
    .filter((call) => call.path.endsWith('/stop'))
    .map((call) => [call.path, RunStop.parse(call.body).operationId]);

function renderStatus(value: ReturnType<typeof transcript>) {
  const state = parseState({ bots: [CHEF] });
  const view = renderWorkspace(<Status transcript={value} />, workspaceValue(state));
  return (next: ReturnType<typeof transcript>) =>
    view.rerenderWith(workspaceValue(state), <Status transcript={next} />);
}

test('the group row keeps Try Stop again after the run reads back as cancelled', async () => {
  let attempt = 0;
  const { posts } = stubFetch((path, body) =>
    path.endsWith('/stop')
      ? ++attempt === 1
        ? v1Error('Stop could not be requested.', 503, 'unavailable')
        : accepted(body)
      : {},
  );
  const rerender = renderStatus(transcript({ status: [working(true)] }));
  fireEvent.click(screen.getByRole('button', { name: 'Stop Chef’s run' }));
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe('Stop could not be requested.'),
  );
  const first = String(stops(posts)[0]?.[1]);
  await act(async () => {
    rerender(transcript({ stopRetry: [{ ...unfinished, operationId: first }] }));
  });
  expect(screen.getByText('Chef stopped, but part of your Stop didn’t finish.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Try Stop again' }));
  await waitFor(() => expect(stops(posts)).toHaveLength(2));
  expect(stops(posts)).toEqual([
    ['/api/v1/runs/r1/stop', first],
    ['/api/v1/runs/r1/stop', first],
  ]);
});

test('another group member never sees the requester’s Stop or its retry', () => {
  stubFetch();
  renderStatus(transcript({ status: [working(false)] }));
  expect(screen.queryByRole('button', { name: /Stop/ })).toBeNull();
  renderStatus(transcript({}));
  expect(screen.queryByRole('button', { name: /Stop/ })).toBeNull();
});

test('a completed group row keeps Review and offers no Stop', () => {
  stubFetch();
  renderStatus(
    transcript({
      status: [{ ...working(false), forYou: true, state: 'waiting', target: 'schedule-1' }],
    }),
  );
  expect(screen.getByRole('button', { name: 'Review' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Stop/ })).toBeNull();
});

async function renderThread(
  stopRetry: typeof unfinished | null,
  groupStopRetry: (typeof unfinished)[],
) {
  const state = parseState({
    bots: [CHEF],
    groups: [GROUP],
    chats: [
      {
        id: 'c1',
        botId: 'chef',
        title: 'Chef',
        groupId: 'g1',
        access: { canSend: false },
        busy: false,
        lastRunId: 'r1',
        lastRunStatus: 'cancelled',
        stopRetry,
      },
    ],
  });
  const chat = state.chats[0]!;
  const refresh = vi.fn(async () => {});
  const Thread = () =>
    composerBlocked({ state, chat, bot: state.bots[0], openGroup: vi.fn(), refresh });
  const view = renderWorkspace(<Thread />, workspaceValue(state));
  await act(async () => {
    view.client.setQueryData(groupKey('g1'), transcript({ stopRetry: groupStopRetry }));
  });
  return refresh;
}

test('the group’s bot thread offers the requester the unfinished Stop under its saved identity', async () => {
  const { posts } = stubFetch((path, body) => (path.endsWith('/stop') ? accepted(body) : {}));
  const refresh = await renderThread(unfinished, [unfinished]);
  fireEvent.click(await screen.findByRole('button', { name: 'Try Stop again' }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(stops(posts)).toEqual([['/api/v1/runs/r1/stop', OPERATION]]);
});

test('the group’s bot thread offers another member no Stop', async () => {
  stubFetch();
  await renderThread(null, []);
  expect(screen.queryByRole('button', { name: /Stop/ })).toBeNull();
});

test('a group’s unfinished Stop can be dismissed, and its card goes with it', () => {
  stubFetch();
  const operationId = 'd7a4b6de-1d0c-4c0e-9f5f-6fd4b2b6c002';
  renderStatus(transcript({ stopRetry: [{ ...unfinished, operationId }] }));
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss Stop problem' }));
  expect(screen.queryByText(/part of your Stop didn’t finish/)).toBeNull();
  expect(screen.queryByRole('button', { name: /Stop/ })).toBeNull();
});
