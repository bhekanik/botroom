import { cardDismissalKey } from '@/data';
import { askQueue } from '@/transcript';
import { SettingChangeCard } from '@/chat/cards/SettingChangeCard';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Composer } from '@/chat/Composer';
import { canStopChat } from '@/transcript/work';
import { ApprovalCard } from '@/chat/cards/ApprovalCards';
import { DismissReminder, resetDecisions } from '@/decision-cards';
import { ScheduleCard } from '@/chat/cards/ScheduleProposalCard';
import {
  CHAT,
  renderInRouter,
  renderWorkspace,
  snapshot,
  stubFetch,
  workspaceValue,
} from './harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  vi.unstubAllGlobals();
  resetDecisions();
});

test('Stop remains available for a background teammate after the caller finishes its slice', async () => {
  const { posts } = stubFetch((path, body) => ({
    operationId: (body as { operationId: string }).operationId,
    operation: 'run.stop',
    runId: path.split('/')[4],
    status: 'cancellation_requested',
  }));
  const chat = (pendingTeammateTask: boolean) =>
    snapshot({ chats: [{ ...CHAT, busy: false, pendingTeammateTask }] });
  const value = workspaceValue(chat(true));
  const view = renderWorkspace(<Composer />, value);
  fireEvent.click(screen.getByRole('button', { name: 'Stop working' }));
  await waitFor(() => expect(value.refresh).toHaveBeenCalledTimes(1));
  expect(posts()).toEqual([
    expect.objectContaining({
      path: '/api/v1/runs/run-1/stop',
      body: { operationId: expect.any(String) },
    }),
  ]);
  expect(screen.queryByRole('alert')).toBeNull();
  view.rerenderWith(workspaceValue(chat(false)), <Composer />);
  expect(screen.queryByRole('button', { name: 'Stop working' })).toBeNull();
});

test('a schedule decision posts exactly { approved } to the proposal', async () => {
  const { posts } = stubFetch((path) =>
    path === '/api/v1/schedule-proposals/one/decision'
      ? {
          approved: true,
          schedule: {
            id: 's',
            botId: 'bot',
            chatId: 'here',
            prompt: 'Reminder',
            spec: { type: 'interval', minutes: 5 },
            nextDue: 1,
            lastDay: '',
            enabled: true,
            revision: 0,
            runsAsYou: true,
          },
        }
      : {},
  );
  const state = snapshot({
    scheduleProposals: [
      {
        id: 'one',
        chatId: 'here',
        status: 'pending',
        prompt: 'Reminder',
        spec: { type: 'interval', minutes: 5 },
        occurrences: [1],
      },
    ],
  });
  await renderInRouter(
    <ScheduleCard proposal={state.scheduleProposals[0]!} />,
    workspaceValue(state),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Change it' }));
  await waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]).toMatchObject({
    path: '/api/v1/schedule-proposals/one/decision',
    body: { approved: true },
  });
  expect(await screen.findByRole('button', { name: 'Manage in Schedules' })).toBeTruthy();
});

test('Don’t run posts a deny bound to the card’s fingerprint, and the chat waiting on it can still be stopped', async () => {
  const { posts } = stubFetch();
  const state = snapshot({
    approvals: [
      {
        id: 'a1',
        jobId: 'job-1',
        workerId: 'w',
        fingerprint: 'fp',
        status: 'pending',
        updated: 1,
        payload: {
          engine: 'codex',
          kind: 'command',
          workspaceId: 'scratch',
          details: { reason: 'Write the file' },
          sessionId: 's',
          deadline: 1893492000000,
        },
      },
    ],
    workers: [{ id: 'w', name: 'Mac', online: true }],
    jobs: [
      {
        id: 'job-1',
        chatId: 'here',
        status: 'waiting_approval',
        input: { workspaceId: 'scratch' },
      },
    ],
  });
  renderWorkspace(<ApprovalCard approval={state.approvals[0]!} />, workspaceValue(state));
  fireEvent.click(screen.getByRole('button', { name: 'Don’t run' }));
  await waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]).toEqual(
    expect.objectContaining({
      path: '/api/v1/approvals/a1/decision',
      body: {
        operationId: expect.any(String),
        fingerprint: 'fp',
        decision: 'deny',
        dwellMs: expect.any(Number),
      },
    }),
  );
  expect(canStopChat(state.chats[0], state)).toBe(true);
});

test('dismissing a read-only approval sends no decision and lets the next question through', async () => {
  const { posts } = stubFetch();
  const state = snapshot({
    approvals: [
      {
        id: 'read-only',
        jobId: 'j',
        workerId: 'not-mine',
        status: 'pending',
        created: 1,
        updated: 1,
        payload: { kind: 'command', details: {}, deadline: 1893492000000 },
      },
    ],
    intentQuestions: [{ id: 'next', chatId: 'here', status: 'pending', created: 2 }],
  });
  const key = cardDismissalKey('here', 'approval-read-only');
  expect(askQueue(state, 'here').live).toBe('approval-read-only');
  renderWorkspace(<ApprovalCard approval={state.approvals[0]!} />, workspaceValue(state));
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(screen.queryByRole('article')).toBeNull();
  expect(posts()).toEqual([]);
  expect(JSON.parse(localStorage.getItem('botroom.dismissed') ?? '[]')).toContain(key);
  expect(askQueue(state, 'here', undefined, new Set([key])).live).toBe('intent-next');
});

test('closing a changed setting after confirmation failed never reapplies or cancels it', async () => {
  const { posts } = stubFetch((path) =>
    path.endsWith('/access')
      ? { changed: true, before: 'full', after: 'ask' }
      : new Response('', { status: 503 }),
  );
  const state = snapshot({
    settingCards: [
      {
        id: 'saved',
        chatId: 'here',
        created: 1,
        status: 'pending',
        setting: 'change',
        change: {
          setting: 'computer_access',
          input: { workerId: 'w', access: 'ask' },
          title: 'Ask first',
          reason: 'Review access',
        },
      },
    ],
  });
  await renderInRouter(<SettingChangeCard card={state.settingCards[0]!} />, workspaceValue(state));
  fireEvent.click(await screen.findByRole('button', { name: 'Apply' }));
  const close = await screen.findByRole('button', { name: 'Dismiss' });
  await waitFor(() => expect(close.hasAttribute('disabled')).toBe(false));
  fireEvent.click(close);
  expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Finish confirming' }));
  await waitFor(() => expect(posts()).toHaveLength(3));
  expect(posts().map((p) => p.path.split('/').at(-1))).toEqual(['access', 'answer', 'answer']);
});

test.each(['escalation-2', 'reconnect-next'])(
  'Not now acknowledges %s without replying',
  async (target) => {
    const { posts } = stubFetch(() => ({ saved: true }));
    const value = workspaceValue(snapshot());
    renderWorkspace(<DismissReminder chatId="here" target={target} />, value);
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(value.refresh).toHaveBeenCalledTimes(1));
    expect(posts()).toEqual([
      expect.objectContaining({
        path: '/api/v1/attention/seen',
        body: { chatId: 'here', context: 'session-a', runId: target },
      }),
    ]);
  },
);
