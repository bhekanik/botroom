import { fireEvent, screen, waitFor } from '@testing-library/react';
import { buildTranscript } from '@/transcript/transcript';
import { FailureRow, StoppedRow } from '@/chat/MessageRows';
import { renderInRouter, snapshot, stubFetch, v1Error, workspaceValue } from './harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => vi.unstubAllGlobals());

const RAW =
  '429 {"error":{"type":"insufficient_quota","message":"You exceeded your current quota, check billing"}}';
const entries = [
  {
    id: 1,
    kind: 'botroom.input',
    data: { runId: 'r1', token: 't' },
    model: [{ role: 'user', content: 'plan my week', timestamp: 1000 }],
  },
  {
    id: 2,
    model: [
      {
        role: 'assistant',
        content: [],
        stopReason: 'error',
        errorMessage: RAW,
        timestamp: 2000,
        failure: {
          kind: 'credits',
          text: 'OpenAI credits ran out',
          retryClass: 'quota',
          nextModel: true,
        },
      },
    ],
  },
];
const state = snapshot({
  view: { entries, docs: {} },
  chats: [
    {
      id: 'here',
      botId: 'bot',
      title: 'Garden',
      parentId: null,
      created: '2026-11-01T00:00:00Z',
      busy: false,
      lastRunStatus: 'failed',
      retry: {
        runId: 'r1',
        canRetry: true,
        failedModels: [{ provider: 'openai', id: 'gpt-5.5' }],
      },
      conversationModel: {
        override: null,
        effective: { provider: 'openai', model: 'gpt-5.5' },
        revision: 2,
      },
      access: { mine: true },
    },
  ],
});
function Row() {
  const rows = buildTranscript(state, 'here', 'bot', null);
  const row = rows.find((r) => r.kind === 'failure');
  if (!row || row.kind !== 'failure') return null;
  return (
    <FailureRow
      botId="bot"
      chatId="here"
      text={row.text}
      date={row.date}
      receivedId={null}
      failure={row.failure}
      latest={row.latest}
    />
  );
}

test('Retry posts once per click burst, reuses its action id after a lost or unclear response, and takes a new one after a refusal', async () => {
  let attempt = 0;
  const { posts } = stubFetch((path) => {
    if (path !== '/api/v1/chats/here/retry') return {};
    attempt++;
    if (attempt === 1) throw new TypeError('network down');
    if (attempt === 2) return { data: {} };
    if (attempt === 3)
      return new Response(
        JSON.stringify({
          error: {
            code: 'outcome_unknown',
            message: 'The retry outcome is unknown.',
            outcome: 'unknown',
          },
        }),
        { status: 503 },
      );
    return v1Error('Only the latest reply can be retried.');
  });
  await renderInRouter(<Row />, workspaceValue(state));
  const retry = () => fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  const button = screen.getByRole('button', { name: 'Retry' });
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toMatch(/^Couldn’t retry\. Can’t reach Botroom/),
  );
  expect(posts()).toHaveLength(1);
  retry();
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe(
      'Couldn’t retry. Botroom didn’t confirm it. Try again.',
    ),
  );
  retry();
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe(
      'Couldn’t retry. The retry outcome is unknown.',
    ),
  );
  retry();
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe(
      'Couldn’t retry. Only the latest reply can be retried.',
    ),
  );
  const ids = posts().map((c) => (c.body as { operationId: string }).operationId);
  expect(new Set(ids).size).toBe(1);
  expect(ids).toHaveLength(4);
  retry();
  await waitFor(() => expect(posts()).toHaveLength(5));
  expect((posts()[4]!.body as { operationId: string }).operationId).not.toBe(ids[0]);
});

const withChat = (extra: object, retry: object = {}) => ({
  ...state,
  chats: state.chats.map((chat) => ({ ...chat, ...extra, retry: { ...chat.retry!, ...retry } })),
});
const row = (kind: string, text: string, extra: object = {}) => (
  <FailureRow
    botId="bot"
    chatId="here"
    text={RAW}
    date={null}
    receivedId={null}
    failure={{ kind, text }}
    latest
    ended
    {...extra}
  />
);
const buttons = () => screen.queryAllByRole('button').map((button) => button.textContent);

test('while the bot tries again the row says so and offers nothing to press', async () => {
  await renderInRouter(
    row('credits', 'OpenAI credits ran out', { recovering: true, ended: false, latest: false }),
    workspaceValue(state),
  );
  expect(screen.getByText('OpenAI credits ran out. Trying again…')).toBeTruthy();
  expect(buttons()).toEqual([]);
});

test('a past failure is one line that opens the raw error', async () => {
  await renderInRouter(
    row('credits', 'OpenAI credits ran out', { ended: false, latest: false }),
    workspaceValue(state),
  );
  expect(buttons()).toEqual(['An earlier try didn’t finish: OpenAI credits ran out']);
  expect(screen.queryByText(RAW)).toBeNull();
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByText(RAW)).toBeTruthy();
});

test('a retry the doctor has booked shows its time and skips the advice to do it by hand', async () => {
  const waiting = withChat({
    doctor: { status: 'waiting', nextAt: '2026-11-01T10:05:00Z', attempt: 1, actionId: 'd1' },
  });
  await renderInRouter(row('network', 'Couldn’t reach OpenAI'), workspaceValue(waiting));
  expect(screen.queryByText('Couldn’t finish')).toBeNull();
  expect(screen.getByRole('button', { name: 'Retry now' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Don’t retry' })).toBeTruthy();
});

test('work already started is said next to Retry, and a cut-off reply can be retried', async () => {
  const cut = withChat({ lastRunStatus: 'interrupted' }, { startedWork: true, failedModels: [] });
  await renderInRouter(
    <StoppedRow botId="bot" chatId="here" latest cut="interrupted" alone />,
    workspaceValue(cut),
  );
  expect(screen.getByText('This reply was cut off before it finished')).toBeTruthy();
  expect(screen.getByText(/It had already started on this/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Retry' })).toHaveProperty('disabled', false);
});
