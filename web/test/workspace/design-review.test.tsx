import { buildTranscript } from '@/transcript/transcript';
import { snapshot } from './harness';

test('a turn’s cost line sums the money of its runs and totals their tokens; a subscription-only turn shows none', () => {
  const entries = [
    { id: 1, model: [{ role: 'user', content: 'one', timestamp: 100 }] },
    {
      id: 2,
      model: [{ role: 'assistant', content: [{ type: 'text', text: 'first' }], timestamp: 150 }],
    },
    { id: 3, model: [{ role: 'user', content: 'two', timestamp: 300 }] },
    {
      id: 4,
      model: [{ role: 'assistant', content: [{ type: 'text', text: 'second' }], timestamp: 350 }],
    },
  ];
  const runCosts = [
    { runId: 'a', started: 100, at: 160, amountMicros: 250_000, tokens: 9_200 },
    { runId: 'b', started: 110, at: 170, amountMicros: null, tokens: 4 },
    { runId: 'c', started: 120, at: 180, amountMicros: 1_840_000, tokens: 40_800 },
    { runId: 'd', started: 300, at: 360, amountMicros: null, tokens: 900 },
    { runId: 'empty', started: 300, at: 361, amountMicros: null, tokens: 0 },
  ];
  const costs = buildTranscript(
    snapshot({ view: { entries, docs: {} }, runCosts }),
    'here',
    'bot',
    null,
  ).filter((r) => r.kind === 'cost');
  expect(costs).toEqual([
    { kind: 'cost', key: 'cost-a', runIds: ['a', 'b', 'c'], text: '$2.09 · 50k tokens' },
  ]);
});
