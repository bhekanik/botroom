import { buildTranscript, splitTail } from '@/transcript/transcript';
import { snapshot } from '../workspace/harness';

const T0 = Date.parse('2026-11-01T10:00:00Z');
const say = (id: number, role: 'user' | 'assistant', at: number) => ({
  id,
  model: [{ role, content: `m${id}`, timestamp: at }],
});

test('with earlier messages unloaded, a card made before the window that still waits goes to the end, by the composer', () => {
  const rows = buildTranscript(
    snapshot({
      view: {
        entries: [say(41, 'user', T0), say(42, 'assistant', T0 + 1000)],
        docs: {},
        window: {
          start: 40,
          total: 44,
          firstId: 41,
          lastId: 44,
          hasEarlier: true,
          hasLater: false,
        },
      },
      approvals: [{ id: 'new', jobId: 'j2', status: 'pending', created: T0 - 4000, payload: {} }],
    }),
    'here',
    'bot',
    null,
  );
  expect(rows.at(-1)?.key).toBe('approval-new');
  expect(splitTail(rows).tail.map((row) => row.key)).toEqual(['approval-new']);
});
