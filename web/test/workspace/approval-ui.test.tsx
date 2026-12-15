import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Composer } from '@/chat/Composer';
import { canStopChat } from '@/transcript/work';
import { ApprovalCard } from '@/chat/cards/ApprovalCards';
import { resetDecisions } from '@/decision-cards';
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
