import { buildTranscript } from '@/transcript/transcript';
import { snapshot } from '../workspace/harness';

const input = (id: number, runId: string, at: number, extra: object = {}) => ({
  id,
  kind: 'botroom.input',
  data: { runId, token: `t-${id}`, ...extra },
  model: [{ role: 'user', content: 'plan my week', timestamp: at }],
});
const chat = {
  id: 'here',
  botId: 'bot',
  title: 'G',
  parentId: null,
  created: '2026-11-01T00:00:00Z',
  busy: false,
  lastRunStatus: 'interrupted',
  retry: { runId: 'r2', canRetry: true, failedModels: [] },
  access: { mine: true },
};
const failed = {
  id: 2,
  model: [
    {
      role: 'assistant',
      content: [],
      stopReason: 'error',
      errorMessage: '429 quota',
      timestamp: 2000,
    },
  ],
};
const cutOff = {
  id: 4,
  kind: 'pi.assistant',
  model: [
    {
      role: 'assistant',
      content: [{ type: 'text', text: 'Here is the first half' }],
      stopReason: 'aborted',
      timestamp: 4000,
    },
  ],
};
const retryRows = (entries: object[]) =>
  buildTranscript(
    snapshot({ view: { entries, docs: {} }, chats: [chat] }),
    'here',
    'bot',
    null,
  ).filter((row) => (row.kind === 'failure' || row.kind === 'stopped') && row.latest);

test('a failed turn that was retried and then cut off offers a single Retry, on the cut-off reply', () => {
  const rows = retryRows([
    input(1, 'r1', 1000),
    failed,
    input(3, 'r2', 3000, { retryOf: 'r1' }),
    cutOff,
  ]);
  expect(rows.map((row) => row.kind)).toEqual(['stopped']);
});

const rowsOf = (entries: object[], extra: object) =>
  buildTranscript(
    snapshot({ view: { entries, docs: {} }, chats: [{ ...chat, ...extra }] }),
    'here',
    'bot',
    null,
  );
const failure = (rows: ReturnType<typeof rowsOf>) => rows.find((row) => row.kind === 'failure');

test('a failure is recovering while the bot still works, ended when the run failed, and past once a reply follows', () => {
  const asked = [input(1, 'r1', 1000), failed];
  expect(
    failure(rowsOf(asked, { busy: true, lastRunStatus: 'running', retry: null })),
  ).toMatchObject({ recovering: true, ended: false, latest: false });
  expect(failure(rowsOf(asked, { lastRunStatus: 'failed' }))).toMatchObject({
    recovering: false,
    ended: true,
    latest: true,
  });
  const answered = {
    id: 3,
    kind: 'pi.assistant',
    model: [{ role: 'assistant', content: 'Here it is', stopReason: 'stop', timestamp: 3000 }],
  };
  expect(
    failure(rowsOf([...asked, answered], { lastRunStatus: 'completed', retry: null })),
  ).toMatchObject({ recovering: false, ended: false, latest: false });
});

test.each(['interrupted', 'expired'])(
  'a turn that ended %s before any words still gets one row to retry from',
  (lastRunStatus) => {
    const rows = rowsOf([input(1, 'r2', 1000)], { lastRunStatus });
    expect(rows.at(-1)).toMatchObject({
      kind: 'stopped',
      latest: true,
      cut: lastRunStatus,
      alone: true,
    });
    expect(
      rowsOf([input(1, 'r2', 1000)], { lastRunStatus, retry: null }).some(
        (row) => row.kind === 'stopped',
      ),
    ).toBe(false);
  },
);

test('an unanswered request right after a failure stays in that failure’s row, with both errors in its details', () => {
  const unanswered = {
    id: 3,
    model: [
      {
        ...failed.model[0]!,
        errorMessage: 'may have been sent',
        failure: { kind: 'restart', text: 'The connection to the model was cut off' },
      },
    ],
  };
  const rows = rowsOf([input(1, 'r1', 1000), failed, unanswered], { lastRunStatus: 'failed' });
  expect(rows.filter((row) => row.kind === 'failure')).toMatchObject([
    { text: '429 quota\nmay have been sent', latest: true, ended: true },
  ]);
});
