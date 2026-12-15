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
