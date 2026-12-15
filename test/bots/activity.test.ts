import { test } from 'node:test';
import assert from 'node:assert/strict';
import { botActivity } from '../../server/bots/activity.ts';
import type { ActivityWorld } from '../../server/bots/activity.ts';

const NOW = Date.parse('2026-11-04T12:00:00Z');
const BOT = 'bot-a',
  OTHER = 'bot-b';

type World = Omit<ActivityWorld, 'latestRun' | 'jobs'> & {
  latestRun: Map<string, { status: string; created: number }>;
  jobs: { chatId: string; status: string; created: number; input?: object }[];
};
function world(overrides: Partial<World> = {}) {
  return {
    now: NOW,
    bots: new Map([
      [BOT, { provider: 'openai', model: 'm' }],
      [OTHER, { provider: 'openai', model: 'm' }],
    ]),
    chats: [
      { id: 'a1', botId: BOT },
      { id: 'a2', botId: BOT },
      { id: 'b1', botId: OTHER },
    ],
    running: new Map(),
    latestRun: new Map(),
    tools: new Map(),
    writing: new Set(),
    jobs: [],
    pending: [],
    answered: [],
    dreams: new Map(),
    modelAvailable: () => true,
    previous: new Map(),
    ...overrides,
  } as ActivityWorld;
}
const run = (created = NOW - 5000) => ({ id: 'r', created });

test('priority: needs-you > failed > working > writing > thinking > waiting > dreaming > offline > idle', () => {
  const rows: Record<string, Partial<World>> = {
    'needs-you': { pending: [{ chatId: 'a1', target: 'policy-1' }] },
    failed: { latestRun: new Map([['a3', { status: 'failed', created: NOW }]]) },
    working: { jobs: [{ chatId: 'a1', status: 'running', created: NOW }] },
    writing: { running: new Map([['a2', run()]]), writing: new Set(['a2']) },
    thinking: { running: new Map([['a1', run()]]) },
    waiting: { answered: [{ chatId: 'a1' }] },
    dreaming: { dreams: new Map([[BOT, { chatId: 'a1', created: NOW }]]) },
    offline: { modelAvailable: () => false },
  };
  const order = [
    'needs-you',
    'failed',
    'working',
    'writing',
    'thinking',
    'waiting',
    'dreaming',
    'offline',
  ];
  for (let i = 0; i < order.length; i++) {
    const present = order
      .slice(i)
      .filter((state) => !(order[i] === 'failed' && (state === 'writing' || state === 'thinking')));
    const active = Object.assign({}, ...present.map((state) => rows[state]));
    if (present.includes('writing') && present.includes('thinking'))
      active.running = new Map([
        ['a1', run()],
        ['a2', run()],
      ]);
    const chats = [...world().chats, { id: 'a3', botId: BOT }];
    assert.equal(
      botActivity(BOT, world({ ...active, chats })).state,
      order[i],
      `with ${present.join(', ')}`,
    );
  }
  assert.deepEqual(botActivity(BOT, world()), {
    state: 'idle',
    chatId: null,
    label: '',
    since: new Date(NOW).toISOString(),
    needsYou: 0,
  });
});

test('botActivity surfaces formatted tool labels and thinking hints while preserving state priority', () => {
  const working = botActivity(
    BOT,
    world({
      running: new Map([['a1', run()]]),
      tools: new Map([['a1', 'web_read']]),
      toolLabels: new Map([['a1', 'Reading docs.stripe.com']]),
    }),
  );
  assert.equal(working.state, 'working');
  assert.equal(working.label, 'Reading docs.stripe.com');

  const thinking = botActivity(
    BOT,
    world({
      running: new Map([['a1', run()]]),
      thinkingHints: new Map([['a1', 'Comparing pricing tiers']]),
    }),
  );
  assert.equal(thinking.state, 'thinking');
  assert.equal(thinking.label, 'Comparing pricing tiers');
});

test('passive proposed constraints do not override active work and expose summary when idle', () => {
  const passivePending = [
    {
      chatId: 'a1',
      target: 'constraint-r1',
      body: 'Do not call computer_run during scheduled PR watch.',
      priority: 'passive' as const,
    },
    {
      chatId: 'a1',
      target: 'constraint-r2',
      body: 'Confirm before sending weekend calendar invites.',
      priority: 'passive' as const,
    },
  ];
  const activeRun = botActivity(
    BOT,
    world({
      running: new Map([['a1', run()]]),
      tools: new Map([['a1', 'web_read']]),
      toolLabels: new Map([['a1', 'Checking workflow runs']]),
      pending: passivePending,
    }),
  );
  assert.equal(activeRun.state, 'working');
  assert.equal(activeRun.label, 'Checking workflow runs');
  assert.equal(activeRun.needsYou, 2);

  const idleWithPassive = botActivity(BOT, world({ pending: passivePending }));
  assert.equal(idleWithPassive.state, 'needs-you');
  assert.equal(idleWithPassive.target, 'constraint-r1');
  assert.equal(idleWithPassive.summary, 'Do not call computer_run during scheduled PR watch.');
  assert.equal(idleWithPassive.needsYou, 2);

  const blockingOverridesActive = botActivity(
    BOT,
    world({
      running: new Map([['a1', run()]]),
      pending: [
        ...passivePending,
        {
          chatId: 'a1',
          target: 'policy-p1',
          crossing: 'Send email to team',
          priority: 'normal' as const,
        },
      ],
    }),
  );
  assert.equal(blockingOverridesActive.state, 'needs-you');
  assert.equal(blockingOverridesActive.target, 'policy-p1');
  assert.equal(blockingOverridesActive.summary, 'Send email to team');
  assert.equal(blockingOverridesActive.needsYou, 3);
});
