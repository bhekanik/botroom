import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { buildTranscript } from '@/transcript/transcript';
import { drafts } from '@/data/drafts';
import { PolicyCardView } from '@/chat/cards/ApprovalCards';
import { resetDecisions } from '@/decision-cards';
import { IntentCard, SetupCard } from '@/chat/cards/QuestionCards';
import { renderWorkspace, snapshot, stubFetch, workspaceValue } from './harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  vi.unstubAllGlobals();
  resetDecisions();
  drafts.setContext(null);
  drafts.setContext('reset');
});

const setup = {
  botId: 'bot',
  introChatId: 'here',
  editorChatId: 'here',
  status: 'active',
  step: 0,
  revision: 2,
  currentRevision: 4,
  introduction: 'Tentative <script>role</script>',
  questions: [{ key: 'job' }, { key: 'more' }],
  question: { key: 'job', question: 'Job?', options: ['Sources', '<img onerror=bad()>'] },
  answers: {},
  brief: 'Brief',
  currentResponsibility: 'Current role',
  conflict: false,
};

const card = {
  id: 'card',
  chatId: 'original',
  fingerprint: 'exact',
  revision: 3,
  step: 0,
  status: 'pending',
  created: 1,
  questions: [{ question: 'Which?', options: ['A'] }],
  question: { question: 'Which?', options: ['A'] },
  answers: [],
};

test('a task answer posts once to the card’s own chat, fingerprint and revision, and a rejected receipt keeps it for a retry of the same request', async () => {
  drafts.setContext('receipt-proof');
  const state = snapshot({
    chats: [
      { id: 'original', botId: 'bot', title: 'o' },
      { id: 'another-chat', botId: 'bot', title: 'b' },
    ],
    intentQuestions: [card],
  });
  let output: unknown = {};
  let release: () => void = () => {
    throw new Error('The request has not started.');
  };
  const { posts } = stubFetch(
    () =>
      new Promise((resolve) => {
        release = () => resolve(output);
      }),
  );
  const { container } = renderWorkspace(
    <IntentCard card={state.intentQuestions[0]!} />,
    workspaceValue(state, { chatId: 'another-chat' }),
  );
  const field = container.querySelector('textarea')!;
  fireEvent.change(field, { target: { value: 'Custom answer' } });
  const button = screen.getByRole('button', { name: 'Save answer' });
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]).toEqual(
    expect.objectContaining({
      path: '/api/v1/chats/original/questions/card/answer',
      body: {
        fingerprint: 'exact',
        expectedRevision: 3,
        action: 'answer',
        answer: 'Custom answer',
      },
    }),
  );
  await act(async () => {
    release();
  });
  await screen.findByText('Couldn’t confirm your answer.');
  expect(field.value).toBe('Custom answer');
  expect(drafts.get('intent:card:0')).toBe('Custom answer');
  output = {
    ...card,
    status: 'answered',
    revision: 4,
    step: 1,
    question: null,
    answers: ['Custom answer'],
  };
  fireEvent.click(button);
  await waitFor(() => expect(posts()).toHaveLength(2));
  await act(async () => {
    release();
  });
  await waitFor(() => expect(drafts.has('intent:card:0')).toBe(false));
  expect(posts()[1]!.body).toEqual(posts()[0]!.body);
});

test('a question its schedule or bot outlived says it no longer applies and takes no answer', () => {
  const state = snapshot({
    intentQuestions: [{ ...card, status: 'invalidated', question: null }],
  });
  renderWorkspace(<IntentCard card={state.intentQuestions[0]!} />, workspaceValue(state));
  expect(screen.getByText(/Question no longer applies/)).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: /Submit|Send|Answer/ })).toBeNull();
});

test('a partial answer survives polls that change other card fields', () => {
  drafts.setContext('session-a');
  const state = snapshot({ onboarding: setup });
  const { container, rerenderWith } = renderWorkspace(
    <SetupCard setup={state.onboarding!} />,
    workspaceValue(state),
  );
  const field = container.querySelector('textarea')!;
  fireEvent.change(field, { target: { value: 'Partial answer' } });
  field.focus();
  const next = snapshot({ onboarding: { ...setup, revision: 3 } });
  rerenderWith(workspaceValue(next), <SetupCard setup={next.onboarding!} />);
  const after = container.querySelector('textarea')!;
  expect(after.value).toBe('Partial answer');
  expect(document.activeElement).toBe(after);
});

test('the narrowing form posts only the persisted card id, fingerprint and the two fields', async () => {
  const state = snapshot({
    chats: [
      { id: 'here', botId: 'bot', title: 'x' },
      { id: 'another-chat', botId: 'bot', title: 'y' },
    ],
    policyCards: [
      {
        id: 'original-question',
        chatId: 'here',
        fingerprint: 'exact',
        status: 'pending',
        payload: { kind: 'narrowing', question: 'Which folder?', action: 'file_write' },
      },
    ],
  });
  const { posts } = stubFetch(() => ({
    ...state.policyCards[0]!,
    requestKey: 'rk-narrow',
    revision: 1,
    deadline: 1900000000000,
    created: 1,
    status: 'applied',
  }));
  renderWorkspace(
    <PolicyCardView card={state.policyCards[0]!} />,
    workspaceValue(state, { chatId: 'another-chat' }),
  );
  expect(screen.getByRole('button', { name: 'Don’t add rule' })).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Computer folder'), { target: { value: 'scratch' } });
  fireEvent.change(screen.getByLabelText('Folder'), { target: { value: 'docs' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save & continue' }));
  await waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]).toEqual(
    expect.objectContaining({
      path: '/api/v1/policy-cards/original-question/narrow',
      body: { fingerprint: 'exact', workspaceId: 'scratch', path: 'docs' },
    }),
  );
  expect(await screen.findByText(/You allowed/)).toBeTruthy();
  expect(screen.getByText(/add this folder rule/)).toBeTruthy();
  expect(screen.queryByText(/^pending/i)).toBeNull();
  expect(screen.getByRole('button', { name: 'Manage in Settings → Safety' })).toBeTruthy();
});

test('declining a narrowing card posts deny and settles cleanly', async () => {
  const state = snapshot({
    chats: [{ id: 'here', botId: 'bot', title: 'x' }],
    policyCards: [
      {
        id: 'decline-question',
        chatId: 'here',
        fingerprint: 'fp-decline',
        status: 'pending',
        payload: { kind: 'narrowing', question: 'Which folder?', action: 'file_write' },
      },
    ],
  });
  const { posts } = stubFetch(() => ({
    ...state.policyCards[0]!,
    requestKey: 'rk-decline',
    revision: 1,
    deadline: 1900000000000,
    created: 1,
    status: 'denied',
  }));
  renderWorkspace(
    <PolicyCardView card={state.policyCards[0]!} />,
    workspaceValue(state, { chatId: 'here' }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Don’t add rule' }));
  await waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]).toEqual(
    expect.objectContaining({
      path: '/api/v1/policy-cards/decline-question/decision',
      body: expect.objectContaining({ fingerprint: 'fp-decline', decision: 'deny' }),
    }),
  );
  expect(await screen.findByText(/You denied/)).toBeTruthy();
  expect(screen.getByText(/add this folder rule/)).toBeTruthy();
});

test('policy cards show the exact action, exact-only decisions and escaped content in the right chat', async () => {
  const { posts } = stubFetch();
  const state = snapshot({
    policyCards: [
      {
        id: 'p',
        chatId: 'here',
        fingerprint: 'fp',
        revision: 3,
        status: 'pending',
        deadline: 1900000000000,
        payload: {
          kind: 'job',
          input: { path: '<script>bad()</script>' },
          rememberRule: { action: 'file_write', path: 'note' },
        },
      },
      {
        id: 'other',
        chatId: 'elsewhere',
        fingerprint: 'x',
        status: 'pending',
        payload: { private: 'OTHER_CHAT_SECRET' },
      },
    ],
  });
  expect(
    buildTranscript(state, 'here', 'bot', null)
      .filter((r) => r.kind === 'card')
      .map((r) => r.key),
  ).toEqual(['policy-p']);
  const { container } = renderWorkspace(
    <PolicyCardView card={state.policyCards[0]!} />,
    workspaceValue(state),
  );
  expect(
    screen
      .getAllByRole('button')
      .map((button) => button.textContent?.replace(/\d$/, ''))
      .filter((name) => name !== 'Show exact action'),
  ).toEqual(['Don’t run', 'Run once']);
  expect(screen.queryByRole('button', { name: /Always allow/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Show exact action/ }));
  expect(container.textContent).not.toMatch(/Policy revision/);
  expect(container.textContent).toContain('<script>bad()</script>');
  expect(container.querySelector('script')).toBeNull();
  expect(container.textContent).not.toMatch(/OTHER_CHAT_SECRET/);
  fireEvent.click(screen.getByRole('button', { name: 'Run once' }));
  await waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]).toEqual(
    expect.objectContaining({
      path: '/api/v1/policy-cards/p/decision',
      body: { fingerprint: 'fp', decision: 'allow', remember: false, dwellMs: expect.any(Number) },
    }),
  );
});
