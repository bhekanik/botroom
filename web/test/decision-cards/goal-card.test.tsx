import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { PolicyCardView } from '@/chat/cards/ApprovalCards';
import { GoalNoticeRow, resetDecisions } from '@/decision-cards';
import { renderWorkspace, snapshot, stubFetch, workspaceValue } from '../workspace/harness';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetDecisions();
});

const GOAL = {
  workItemId: 'item-1',
  title: 'Boiler quotes',
  doneWhen: 'Three written quotes are in the Library, compared',
  endsInDays: 7,
  spendLimitMicros: 5_000_000,
};
const CARD = (
  status = 'pending',
  extra: Record<string, unknown> = {},
  goal: Record<string, unknown> = {},
) => ({
  id: 'card-goal',
  chatId: 'here',
  fingerprint: 'fp',
  revision: 2,
  status,
  deadline: Date.now() + 60_000,
  created: Date.now(),
  payload: {
    kind: 'task',
    rootRunId: 'root',
    account: 'owner',
    botId: 'bot',
    principals: ['bot'],
    intent: 'ask three companies and chase them',
    marked: false,
    lines: [{ sink: 'net.send', recipients: ['quotes@example.com'], origin: 'named' }],
    goal: { ...GOAL, ...goal },
    ...extra,
  },
});
const view = (card: ReturnType<typeof CARD>) =>
  renderWorkspace(
    <PolicyCardView card={snapshot({ policyCards: [card] }).policyCards[0]!} />,
    workspaceValue(snapshot({ policyCards: [card] })),
  );

test('the goal card shows the plan, the done-when and the defaults, and Go ahead sends the end and limit the person chose', async () => {
  const { posts } = stubFetch(() => ({}));
  view(CARD());
  expect(document.body.textContent).toContain(
    'Done when three written quotes are in the Library, compared.',
  );
  expect(document.body.textContent).toContain('Send email to quotes@example.com');
  expect(document.body.textContent).toContain('7 days');
  expect(document.body.textContent).toContain('Spend up to$5');
  fireEvent.click(screen.getAllByRole('button', { name: 'Change' })[0]!);
  fireEvent.click(screen.getByRole('button', { name: /14 days/ }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Change' })[1]!);
  fireEvent.click(screen.getByRole('button', { name: '$10' }));
  fireEvent.click(screen.getByRole('button', { name: /^Go ahead/ }));
  await waitFor(() =>
    expect(posts()).toEqual([
      expect.objectContaining({
        path: '/api/v1/policy-cards/card-goal/decision',
        body: expect.objectContaining({
          decision: 'allow',
          goal: { endsInDays: 14, spendLimitMicros: 10_000_000 },
        }),
      }),
    ]),
  );
});

test('Stop on an approved goal stops its work', async () => {
  const { posts } = stubFetch(() => ({
    workItemId: 'item-1',
    state: 'ended',
    spentMicros: 0,
    spendLimitMicros: 5_000_000,
    endsAt: Date.now(),
    endReason: 'stopped',
  }));
  view(
    CARD(
      'applied',
      { granted: true, capabilityIds: ['cap-1'], live: true },
      { endsAt: Date.UTC(2026, 10, 27, 12), state: 'working', spentMicros: 1_200_000 },
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  await waitFor(() =>
    expect(posts()[0]).toEqual(
      expect.objectContaining({ path: '/api/v1/goals/item-1', body: { action: 'stop' } }),
    ),
  );
});

test('a limit notice in the conversation carries Allow $5 more and Stop while the goal is held', async () => {
  const { posts } = stubFetch((_path, body) => ({
    workItemId: 'item-1',
    state: (body as { action: string }).action === 'stop' ? 'ended' : 'working',
    spentMicros: 5_100_000,
    spendLimitMicros: 10_000_000,
    endsAt: Date.now(),
    endReason: (body as { action: string }).action === 'stop' ? 'stopped' : null,
  }));
  const state = snapshot({
    work: [
      {
        id: 'item-1',
        title: 'Boiler quotes',
        kind: 'task',
        status: 'waiting',
        doneWhen: 'Three quotes',
        authority: 'act',
        priority: 1,
        revision: 1,
        created: 1,
        updated: 1,
        goal: {
          state: 'limit',
          spentMicros: 5_100_000,
          spendLimitMicros: 5_000_000,
          endsAt: Date.now() + 86_400_000,
          endReason: null,
          cardId: 'card-goal',
          lines: [],
        },
      },
    ],
  });
  renderWorkspace(
    <GoalNoticeRow
      workItemId="item-1"
      text="PA reached the $5 limit for “Boiler quotes” and stopped."
    />,
    workspaceValue(state),
  );
  expect(document.body.textContent).toContain('PA reached the $5 limit');
  fireEvent.click(screen.getByRole('button', { name: 'Allow $5 more' }));
  await waitFor(() =>
    expect(posts()[0]).toEqual(
      expect.objectContaining({ path: '/api/v1/goals/item-1', body: { action: 'raise' } }),
    ),
  );
  const stop = screen.getByRole<HTMLButtonElement>('button', { name: 'Stop' });
  await waitFor(() => expect(stop.disabled).toBe(false));
  fireEvent.click(stop);
  await waitFor(() => expect(posts()).toHaveLength(2));
  expect(posts()[1]).toEqual(
    expect.objectContaining({ path: '/api/v1/goals/item-1', body: { action: 'stop' } }),
  );
});
