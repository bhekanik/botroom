import { fireEvent, waitFor } from '@testing-library/react';
import { Conversation } from '@/chat/Conversation';
import { resetDecisions } from '@/decision-cards';
import { renderInRouter, snapshot, stubFetch, workspaceValue } from './harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  vi.unstubAllGlobals();
  resetDecisions();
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
const credential = (status: string) => ({
  id: 'req1',
  chatId: 'here',
  botId: 'bot',
  kind: 'new',
  status,
  name: 'gmail_app_password',
  label: 'Gmail app password',
  purpose: 'Read mail over IMAP',
  fingerprint: 'fp-req1',
  created: 2000,
  fields: [{ name: 'value', label: 'Gmail app password', secret: true }],
  use: { hosts: ['imap.gmail.com'], commands: ['mxr'] },
});
const question = (status: string) => ({
  id: 'q1',
  chatId: 'here',
  fingerprint: 'fp-q1',
  revision: 0,
  step: 0,
  status,
  created: 3000,
  question: { question: 'Which inbox?', options: ['Work', 'Home'] },
  questions: [{ question: 'Which inbox?', options: ['Work', 'Home'] }],
  answers: [],
});
const state = (p1 = 'pending', req1 = 'pending', q1 = 'pending') =>
  snapshot({
    intentQuestions: [question(q1)],
    credentialRequests: [credential(req1)],
    policyCards: [policy('p1', p1, 1000), policy('p0', 'denied', 500)],
  });
const liveCards = (container: HTMLElement) =>
  [...container.querySelectorAll('article')].map((card) => card.id);
const queueLine = (container: HTMLElement) =>
  container.querySelector('[data-ask-queue]')?.textContent ?? null;

test('one ask is live at a time: number keys act on it alone, and settling it brings up the next', async () => {
  const { posts } = stubFetch();
  const view = await renderInRouter(<Conversation />, workspaceValue(state()));
  const { container } = view;
  await waitFor(() => expect(liveCards(container)).toEqual(['policy-p1']));
  expect(queueLine(container)).toBe('2 more after this');
  expect(container.querySelectorAll('article[tabindex="0"]').length).toBe(1);
  const live = container.querySelector<HTMLElement>('#policy-p1')!;
  live.focus();
  const decisions = () =>
    posts().filter(
      (call) =>
        call.path.includes('/policy-cards/') ||
        call.path.includes('/credential-requests/') ||
        call.path.includes('/questions'),
    );
  for (const init of [
    { metaKey: true },
    { ctrlKey: true },
    { altKey: true },
    { shiftKey: true },
    { repeat: true },
    { isComposing: true },
  ]) {
    fireEvent.keyDown(live, { key: '1', ...init });
    expect(decisions()).toEqual([]);
    expect(liveCards(container)).toEqual(['policy-p1']);
  }
  fireEvent.keyDown(live, { key: '1' });
  await waitFor(() => expect(decisions()).toHaveLength(1));
  expect(decisions()[0]).toMatchObject({
    path: '/api/v1/policy-cards/p1/decision',
    body: { decision: 'deny' },
  });

  view.update(workspaceValue(state('denied')));
  await waitFor(() => expect(liveCards(container)).toEqual(['credential-req1']));
  view.update(workspaceValue(state('denied', 'saved')));
  await waitFor(() => expect(liveCards(container)).toEqual(['intent-q1']));
  expect(queueLine(container)).toBeNull();
});
