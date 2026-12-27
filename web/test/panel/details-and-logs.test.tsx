import { act, fireEvent, screen } from '@testing-library/react';
import { parseState } from '@/data/schema';
import { DetailsTab } from '@/panel/details/DetailsTab';
import { botWaitingSections } from '@/panel/requests/waiting-rows';
import { HeartbeatSection } from '@/panel/details/HeartbeatSection';
import { LogsHeartbeatsSection } from '@/activity/LogsHeartbeatsSection';
import { LogsCallsSection } from '@/activity/LogsCallsSection';
import { LogsMeetingsSection } from '@/activity/LogsMeetingsSection';
import { LogsPage } from '@/activity/LogsPage';
import { LogsRequestsSection } from '@/activity/LogsRequestsSection';
import {
  BOT,
  renderInRouter,
  renderWorkspace,
  snapshot,
  stubFetch,
  v1Error,
  workspaceValue,
} from '../workspace/harness';
import { skillSnapshot } from '../settings/skill-fixtures';

vi.mock('@/faces/BotFace', () => ({
  BotFace: ({ label }: { label?: string }) => <span data-face={label ?? ''} />,
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

const bot = parseState({ bots: [BOT] }).bots[0]!;

const active = { botId: bot.id, state: 'active', quietWindows: [], intervalMinutes: 60 };

test('DetailsTab stays focused on overview strip, role, configuration, and quiet footer actions', async () => {
  stubFetch((path) => (path.endsWith('/heartbeat') ? { heartbeat: active } : skillSnapshot()));
  await renderInRouter(<DetailsTab bot={bot} />, workspaceValue(snapshot()));

  const headings = screen.getAllByRole('heading', { level: 3 }).map((el) => el.textContent);
  expect(headings).toEqual(['Configuration', 'Daily plan & wakes']);
  expect(screen.getByRole('button', { name: /^Instructions/ })).toBeTruthy();
  expect(document.querySelector('[data-panel-overview]')).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'Pause' })).toBeTruthy();
  expect(await screen.findByText('Fixture writing')).toBeTruthy();
  expect(screen.getByRole('button', { name: /Activity & logs/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /Delete this bot/ })).toBeTruthy();
  expect(screen.queryByText('Notifications')).toBeNull();
  expect(screen.queryByText(/Settings → Notifications/)).toBeNull();
  expect(screen.queryByText('Schedules')).toBeNull();
  expect(screen.queryByText('Event triggers')).toBeNull();
  expect(screen.queryByText('Recent deliveries')).toBeNull();
  expect(screen.queryByText('Dreaming')).toBeNull();
  expect(screen.queryByText('Meetings')).toBeNull();
});

test('botWaitingSections excludes unread result threads and keeps genuine asks', () => {
  const state = snapshot({
    attention: {
      items: [
        { chatId: 'here', target: 'policy-1', kind: 'input', at: 1000 },
        { chatId: 'here', target: 'entry-99', kind: 'result', at: 2000 },
      ],
      chats: [{ chatId: 'here', replies: 3 }],
    },
  });
  const sections = botWaitingSections(state, bot.id);
  expect(sections.map((s) => s.id)).toEqual(['waiting']);
  expect(sections[0]!.rows).toHaveLength(1);
});

test('LogsPage renders deliveries and category filters cleanly', async () => {
  stubFetch(() => ({ calls: [], meetings: [], runs: [] }));
  const state = snapshot({
    deliveries: [
      {
        id: 'd1',
        botId: bot.id,
        chatId: 'here',
        source: 'schedule',
        subject: 'Friday brief',
        outcome: 'accepted',
        at: Date.now() - 60_000,
      },
    ],
  });
  await renderInRouter(<LogsPage />, workspaceValue(state), '/logs');
  expect(screen.getByRole('heading', { name: 'Activity & logs', level: 1 })).toBeTruthy();
  expect(await screen.findByText('Friday brief')).toBeTruthy();
});

test('returning to activity keeps known calls and meetings during refresh', async () => {
  stubFetch(() => ({ calls: [], meetings: [{ id: 'm1', title: 'Weekly review', botId: bot.id }] }));
  const context = workspaceValue(snapshot());
  const sections = (
    <>
      <LogsCallsSection botId={bot.id} bots={[bot]} showEmpty />
      <LogsMeetingsSection botId={bot.id} bots={[bot]} showEmpty />
    </>
  );
  const view = renderWorkspace(sections, context);
  expect(await screen.findByText('Weekly review')).toBeTruthy();
  expect(await screen.findByText('No calls yet')).toBeTruthy();
  view.rerenderWith(context, null);
  view.rerenderWith(context, sections);
  expect(screen.getByText('Weekly review')).toBeTruthy();
  expect(screen.getByText('No calls yet')).toBeTruthy();
  expect(screen.queryByText('Loading meetings…')).toBeNull();
});

const logs = (botId: string | null, showEmpty = true) => (
  <LogsHeartbeatsSection botId={botId} bots={[bot]} showEmpty={showEmpty} />
);
const retry = () => fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

test('Logs offers a retry after a failed read and only shows an empty list after success', async () => {
  const replies = [v1Error('Offline'), { runs: [] }];
  const { calls } = stubFetch(() => replies.shift());
  const context = workspaceValue(snapshot());
  const view = renderWorkspace(logs(bot.id), context);
  expect(screen.getByText('Loading daily plan checks…')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Daily plans', level: 2 })).toBeTruthy();
  await screen.findByText('Couldn’t load daily plan checks.');
  expect(screen.getByRole('heading', { name: 'Daily plans', level: 2 })).toBeTruthy();
  expect(screen.queryByText('No daily plans yet')).toBeNull();
  retry();
  await screen.findByText('No daily plans yet');
  expect(screen.getByRole('heading', { name: 'Daily plans', level: 2 })).toBeTruthy();
  expect(calls.map((c) => c.path)).toEqual(Array(2).fill('/api/v1/heartbeats/runs?botId=bot'));
  view.rerenderWith(context, logs(bot.id, false));
  expect(screen.queryByText('No daily plans yet')).toBeNull();
});

test('a delayed reply for the previous Logs filter cannot replace the selected bot’s checks', async () => {
  let finish!: (reply: unknown) => void;
  const slow = new Promise((resolve) => {
    finish = resolve;
  });
  const run = {
    id: 'first',
    botId: bot.id,
    summary: 'Latest check',
    status: 'completed',
    created: Date.now(),
  };
  stubFetch((path) => (path.endsWith('?botId=bot') ? { runs: [run] } : slow));
  const context = workspaceValue(snapshot());
  const view = renderWorkspace(logs(null), context);
  view.rerenderWith(context, logs(bot.id));
  await screen.findByText('Latest check');
  expect(screen.getByRole('heading', { name: 'Daily plans', level: 2 })).toBeTruthy();
  await act(async () => {
    finish({ runs: [{ ...run, summary: 'Old filter' }] });
  });
  expect(screen.getByText('Latest check')).toBeTruthy();
  expect(screen.queryByText('Old filter')).toBeNull();
});

const past = (id: number) => ({
  id: `request-${id}`,
  kind: 'approval',
  response: 'decide',
  title: `Past request ${id}`,
  status: 'approved',
  answerable: false,
  created: id,
  deadline: null,
  delivery: null,
});
const pageOf = (requests: unknown[], nextOffset: number | null, available = true) => ({
  available,
  requests,
  total: requests.length,
  counts: {},
  nextOffset,
});
const pastRequests = (state = snapshot()) =>
  renderInRouter(
    <LogsRequestsSection botId={bot.id} bots={[bot]} showEmpty />,
    workspaceValue(state, { chatId: null }),
    '/logs',
  );

test('Logs asks for past requests with no chat open, and a failed next page keeps the list', async () => {
  let down = false;
  const { calls } = stubFetch((path) => {
    if (down) return v1Error('Internal error', 500, 'internal');
    return path.includes('offset=0') ? pageOf([past(1)], 40) : pageOf([past(2)], null);
  });
  await pastRequests(snapshot({ userRequests: null }));
  expect(await screen.findByText('Past request 1')).toBeTruthy();
  expect(calls.map((c) => c.path)).toEqual(['/api/v1/chats/here/requests?offset=0&limit=40']);

  down = true;
  fireEvent.click(screen.getByRole('button', { name: 'Load older requests' }));
  expect(await screen.findByText('Couldn’t load older requests.')).toBeTruthy();
  expect(screen.getByText('Past request 1')).toBeTruthy();

  down = false;
  retry();
  expect(await screen.findByText('Past request 2')).toBeTruthy();
  expect(screen.getByText('Past request 1')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Load older requests' })).toBeNull();
});

test('Logs says when past requests are not available, and never waits for a bot with no chat', async () => {
  const { calls } = stubFetch(() => pageOf([], null, false));
  const view = await pastRequests();
  expect(await screen.findByText('Past requests aren’t available for this bot')).toBeTruthy();
  view.unmount();
  calls.length = 0;

  await pastRequests(snapshot({ chats: [] }));
  expect(await screen.findByText('No past requests')).toBeTruthy();
  expect(calls).toEqual([]);
});

test('Details recovers Pause after a failed read and can still pause the right bot', async () => {
  const replies = [
    v1Error('Offline'),
    { heartbeat: active },
    { heartbeat: { ...active, state: 'paused' } },
  ];
  const { calls } = stubFetch(() => replies.shift());
  renderWorkspace(<HeartbeatSection bot={bot} mine />, workspaceValue(snapshot()));
  await screen.findByText('Couldn’t load heartbeat status.');
  expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
  retry();
  fireEvent.click(await screen.findByRole('button', { name: 'Pause' }));
  await screen.findByRole('button', { name: 'Resume' });
  expect(calls.filter((c) => c.body)).toMatchObject([
    { path: '/api/v1/bots/bot/heartbeat/pause', body: { paused: true } },
  ]);
});

test('Details keeps the last known status and a draft during a failed refresh', async () => {
  const replies = [
    { heartbeat: active },
    v1Error('Offline'),
    { heartbeat: { ...active, state: 'paused' } },
  ];
  stubFetch(() => replies.shift());
  const view = renderWorkspace(<HeartbeatSection bot={bot} mine />, workspaceValue(snapshot()));
  fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
  fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Nap' } });
  view.rerenderWith(workspaceValue(snapshot({ activityCursor: '5' })));
  await screen.findByText(/Couldn’t update heartbeat status/);
  expect(screen.getByRole('button', { name: 'Pause' }).hasAttribute('disabled')).toBe(true);
  retry();
  await screen.findByRole('button', { name: 'Resume' });
  expect(screen.getByDisplayValue('Nap')).toBeTruthy();
});

test('Details ignores a delayed status for the previous bot and never reads a shared bot', async () => {
  let finish!: (reply: unknown) => void;
  const slow = new Promise((resolve) => {
    finish = resolve;
  });
  const other = { ...bot, id: 'other' };
  const { calls } = stubFetch((path) =>
    path.includes('/other/')
      ? { heartbeat: { ...active, botId: other.id, state: 'paused' } }
      : slow,
  );
  const context = workspaceValue(snapshot());
  const view = renderWorkspace(<HeartbeatSection bot={bot} mine />, context);
  view.rerenderWith(context, <HeartbeatSection bot={other} mine />);
  await screen.findByRole('button', { name: 'Resume' });
  await act(async () => {
    finish({ heartbeat: active });
  });
  expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy();
  view.rerenderWith(context, <HeartbeatSection bot={other} mine={false} />);
  expect(screen.queryByRole('region', { name: 'Daily plan & wakes' })).toBeNull();
  expect(calls).toHaveLength(2);
});

test('Details renders upcoming wakes and active event watches for the bot', async () => {
  stubFetch(() => ({
    heartbeat: active,
    upcomingWakes: [
      {
        id: 'w-1',
        title: 'Check invoice reply',
        status: 'waiting',
        nextActionAt: Date.now() + 3_600_000,
      },
    ],
    activeWatches: [
      {
        id: 'watch-1',
        kind: 'arrival',
        label: 'Watch invoices from acme.com',
        workItemId: 'w-1',
        nextCheckAt: Date.now() + 1_800_000,
      },
    ],
  }));
  renderWorkspace(<HeartbeatSection bot={bot} mine />, workspaceValue(snapshot()));
  expect(await screen.findByText('Check invoice reply')).toBeTruthy();
  expect(screen.getByText('Watch invoices from acme.com')).toBeTruthy();
  expect(screen.getByText(/Self-scheduled wake/)).toBeTruthy();
  expect(screen.getByText(/Event watch · wakes only when a matching item arrives/)).toBeTruthy();
});

test('reopening bot details keeps the last daily plan while it refreshes', async () => {
  stubFetch(() => ({ heartbeat: active }));
  const context = workspaceValue(snapshot({ attention: { context: 'session' } }));
  const view = renderWorkspace(<HeartbeatSection bot={bot} mine />, context);
  await screen.findByRole('button', { name: 'Pause' });
  view.rerenderWith(context, null);
  view.rerenderWith(context);
  expect(screen.queryByText('Loading daily plan status…')).toBeNull();
  expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
});
