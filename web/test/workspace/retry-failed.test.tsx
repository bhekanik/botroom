import { fireEvent, screen, waitFor } from '@testing-library/react';
import { buildTranscript } from '@/transcript/transcript';
import { FailureRow } from '@/chat/MessageRows';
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
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Cannot connect/));
  expect(posts()).toHaveLength(1);
  retry();
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe(
      'Could not confirm the retry. Reload before trying again.',
    ),
  );
  retry();
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe('The retry outcome is unknown.'),
  );
  retry();
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe('Only the latest reply can be retried.'),
  );
  const ids = posts().map((c) => (c.body as { operationId: string }).operationId);
  expect(new Set(ids).size).toBe(1);
  expect(ids).toHaveLength(4);
  retry();
  await waitFor(() => expect(posts()).toHaveLength(5));
  expect((posts()[4]!.body as { operationId: string }).operationId).not.toBe(ids[0]);
});
