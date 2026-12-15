import { act, fireEvent, waitFor } from '@testing-library/react';
import { preloadChatParts } from '@/chat';
import { Conversation } from '@/chat/Conversation';
import { resetDecisions, ARRIVAL_KEY_GUARD_MS, resetArrivalFocus } from '@/decision-cards';
import { drafts } from '@/data/drafts';
import { renderInRouter, snapshot, stubFetch, workspaceValue } from './harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetDecisions();
  resetArrivalFocus();
  drafts.clear();
  localStorage.clear();
});

const policy = (id: string, status: string, created: number) => ({
  id,
  chatId: 'here',
  fingerprint: `fp-${id}`,
  revision: 0,
  status,
  deadline: Date.now() + 60_000,
  created,
  payload: { kind: 'rule' },
});
const question = (id: string, status: string, created: number) => ({
  id,
  chatId: 'here',
  fingerprint: `fp-${id}`,
  revision: 0,
  step: 0,
  status,
  created,
  question: { question: 'Which inbox?', options: ['Work', 'Home'] },
  questions: [{ question: 'Which inbox?', options: ['Work', 'Home'] }],
  answers: [],
});
const state = (p1: string | null, p2: string | null = null, q1: string | null = null) =>
  snapshot({
    policyCards: [...(p1 ? [policy('p1', p1, 1000)] : []), ...(p2 ? [policy('p2', p2, 2000)] : [])],
    intentQuestions: q1 ? [question('q1', q1, 3000)] : [],
  });

test('a digit pressed as the card arrives is not an answer', async () => {
  await preloadChatParts();
  const { posts } = stubFetch();
  const view = await renderInRouter(<Conversation />, workspaceValue(state(null)));
  (document.activeElement as HTMLElement | null)?.blur();
  view.update(workspaceValue(state('pending')));
  await waitFor(() => expect(document.activeElement?.id).toBe('policy-p1'));
  const card = document.activeElement as HTMLElement;
  fireEvent.keyDown(card, { key: '1' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(posts().filter((call) => call.path.includes('/decision'))).toHaveLength(0);
  const real = performance.now.bind(performance);
  vi.spyOn(performance, 'now').mockImplementation(() => real() + ARRIVAL_KEY_GUARD_MS + 1);
  await act(async () => {
    fireEvent.keyDown(card, { key: '1' });
  });
  await waitFor(() =>
    expect(posts().filter((call) => call.path.includes('/decision'))).toHaveLength(1),
  );
});

test.each(['new', 'existing'])(
  'a delayed link highlights a %s schedule without taking focus from Pause in Work',
  async (schedule) => {
    await preloadChatParts();
    stubFetch();
    const card = 'schedule-one';
    const pending = snapshot({
      scheduleProposals: [
        {
          id: 'one',
          chatId: 'here',
          status: 'pending',
          prompt: 'Reminder',
          spec: { type: 'interval', minutes: 5 },
          occurrences: [1],
          created: 1000,
        },
      ],
    });
    const view = await renderInRouter(
      <>
        <Conversation />
        <aside data-bot-panel="bot">
          <button>Pause Compare train fares</button>
        </aside>
      </>,
      workspaceValue(schedule === 'new' ? snapshot() : pending, { card, settled: false }),
      '/b/bot/c/here?panel=work&card=schedule-one',
    );
    const pause = view.getByRole('button', { name: 'Pause Compare train fares' });
    act(() => pause.focus());
    await act(async () => view.update(workspaceValue(pending, { card })));
    await waitFor(() =>
      expect(document.getElementById(card)?.classList.contains('animate-pulse-bot')).toBe(true),
    );
    await waitFor(() => expect(view.router.state.location.searchStr).toBe('?panel=work'));
    expect(document.activeElement).toBe(pause);
  },
);

test('opening a waiting request from Work still focuses its card', async () => {
  await preloadChatParts();
  stubFetch();
  const pending = state('pending');
  const view = await renderInRouter(
    <>
      <Conversation />
      <aside data-bot-panel="bot">
        <a href="?card=policy-p1" data-waiting-row>
          Review request
        </a>
      </aside>
    </>,
    workspaceValue(pending),
  );
  act(() => view.getByRole('link', { name: 'Review request' }).focus());
  await act(async () => view.update(workspaceValue(pending, { card: 'policy-p1' })));
  await waitFor(() => expect(document.activeElement?.id).toBe('policy-p1'));
});
