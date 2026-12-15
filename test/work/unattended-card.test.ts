import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';
import type { TestContext } from 'node:test';

import type { Runtime } from '../../server/runtime/compose.ts';

type Call = [name: string, args: JsonObject];
type Plan = (Call | Call[])[];
type Sent = { path: string; body: { entity_id?: string } | null };

const HOST = 'home.example.com';
const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.unattended-card-test-token.0123456789abcdef';
const SECRET = 'test-secret-that-is-long-enough-1234';
const LIGHT: Call = [
  'home_assistant',
  { action: 'call', domain: 'light', service: 'turn_on', entity_id: 'light.peg_board' },
];
const KETTLE: Call = [
  'home_assistant',
  { action: 'call', domain: 'switch', service: 'turn_on', entity_id: 'switch.kettle' },
];
const READ: Call = ['home_assistant', { action: 'states', domain: 'light' }];

function scripted(
  plans: Map<string, Plan>,
  results: { tool: string; error: boolean; text: string }[],
) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const input = JSON.stringify(context.messages[last]?.content);
    const done = context.messages.slice(last + 1).filter((x) => x.role === 'toolResult');
    const key = [...plans.keys()].find((candidate) => input.includes(candidate));
    const plan = key ? plans.get(key)! : [];
    let seen = 0,
      next: Call[] | undefined;
    for (const group of plan) {
      const calls = Array.isArray(group[0]) ? (group as Call[]) : [group as Call];
      if (seen >= done.length) {
        next = calls;
        break;
      }
      seen += calls.length;
    }
    const tail = done.at(-1);
    if (
      tail &&
      !results.some((r) => r.tool === tail.toolName && r.text === JSON.stringify(tail.content))
    )
      results.push({
        tool: tail.toolName,
        error: tail.isError,
        text: JSON.stringify(tail.content),
      });
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: next
        ? next.map(([name, args]) => ({
            type: 'toolCall' as const,
            id: randomUUID(),
            name,
            arguments: args,
          }))
        : [{ type: 'text', text: 'Done.' }],
      stopReason: next ? 'toolUse' : 'stop',
      timestamp: Date.now(),
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}

function outcome(itemId: string, kind: 'done' | 'wait'): Call {
  return [
    'run_outcome',
    kind === 'done'
      ? { outcome: 'done', reason: 'Sent', evidence: 'The light is on', workItemId: itemId }
      : {
          outcome: 'wait',
          reason: 'Waiting for the approval card',
          wakeAt: 4_102_444_800_000,
          workItemId: itemId,
        },
  ];
}

async function harness(t: TestContext) {
  const sent: Sent[] = [];
  const plans = new Map<string, Plan>();
  const results: { tool: string; error: boolean; text: string }[] = [];
  const dir = await mkdtemp(join(tmpdir(), 'unattended-card-'));
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  const fetch = (async (
    url: string | URL | Request,
    init: RequestInit & { body?: string } = {},
  ) => {
    const { pathname } = new URL(url as string);
    if (init.method === 'POST') {
      sent.push({ path: pathname, body: init.body ? JSON.parse(init.body) : null });
      return json([]);
    }
    if (pathname === '/api/') return json({ message: 'API running.' });
    return json([{ entity_id: 'light.peg_board', state: 'off', attributes: {} }]);
  }) as typeof globalThis.fetch;
  const open = async () =>
    createRuntime(dir, {
      models: scripted(plans, results),
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
      keySecret: SECRET,
      homeAssistant: { fetch },
    });
  let runtime = await open();
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  await runtime.homeAssistant.connect('owner', { url: `https://${HOST}`, token: TOKEN });
  const bot = runtime.createBot({ name: 'Home PA', instructions: 'Personal assistant.' }, 'owner');
  const desk = await runtime.desks.ensure(bot.id, 'owner');
  let count = 0;
  async function wake(title: string, plan: (itemId: string) => Plan) {
    const seeded = runtime.store.beginRun(desk.id, `seed-${++count}`, null)!;
    const { item } = runtime.workItems.open(
      desk.id,
      'owner',
      {
        title,
        doneWhen: 'It is done',
        nextAction: 'Do the next thing',
        nextActionAt: Date.now() - 1_000,
        authority: 'act',
      },
      {
        chatId: desk.id,
        account: 'owner',
        runId: seeded.id,
        stopEpoch: 0,
        taskId: `seed-${count}`,
      },
    );
    runtime.store.finishRun(seeded.id, 'completed');
    plans.set(title, plan(item.id));
    results.length = 0;
    await runtime.wake.tick();
    const row = runtime.store.db
      .prepare('SELECT taskChatId,runId FROM wake_runs WHERE workItemId=?')
      .get(item.id) as { taskChatId: string; runId: string };
    return { item, ...row };
  }
  const grantLights = () =>
    runtime.policy.grantCapability({
      account: 'owner',
      botId: bot.id,
      sink: 'net.send',
      dataClass: 'private',
      scope: { hosts: [HOST], methods: ['POST'], pathPrefix: '/api/services/light/' },
      expiresAt: Date.now() + 86_400_000,
      createdBy: 'owner',
    });
  const settle = async (done: () => boolean) => {
    for (let waited = 0; !done() && waited < 15_000; waited += 20)
      await new Promise((resolve) => setTimeout(resolve, 20));
  };
  const due = async (prompt: string, plan: (itemId: string) => Plan) => {
    plans.set(prompt, plan(''));
    results.length = 0;
    const schedule = runtime.automation.create(
      { chatId: desk.id, prompt, spec: { type: 'interval', minutes: 5 } },
      { reviewed: true, account: 'owner' },
    );
    runtime.store.db
      .prepare('UPDATE schedules SET nextDue=? WHERE id=?')
      .run(Date.now() - 1, schedule.id);
    await runtime.automation.tick();
    const read = () =>
      runtime.store.db
        .prepare('SELECT taskChatId,runId,status FROM schedule_runs WHERE scheduleId=?')
        .get(schedule.id) as { taskChatId: string; runId: string | null; status: string };
    await settle(() => !!read() && read().status !== 'prepared' && read().status !== 'running');
    return read();
  };
  return {
    due,
    get runtime(): Runtime {
      return runtime;
    },
    reopen: async () => {
      await runtime.close();
      runtime = await open();
    },
    bot,
    desk,
    sent,
    plans,
    results,
    wake,
    grantLights,
    settle,
  };
}

const pending = (h: { runtime: Runtime }, chatId: string) =>
  h.runtime.policy.cards(chatId).filter((card) => card.status === 'pending');

test(
  'a wake that sends under a capability the person already granted just sends, with no card',
  { timeout: 60000 },
  async (t) => {
    const h = await harness(t);
    h.grantLights();
    const run = await h.wake('Light the peg board', (id) => [READ, LIGHT, outcome(id, 'done')]);
    assert.deepEqual(h.sent, [
      { path: '/api/services/light/turn_on', body: { entity_id: 'light.peg_board' } },
    ]);
    assert.equal(h.runtime.policy.cards(run.taskChatId).length, 0);
    assert.equal(h.runtime.workItems.outcomeFor(run.runId)!.outcome, 'done');
  },
);

test(
  'a wake that wants a new destination queues one card, sends nothing until it is approved, then sends the exact call once',
  { timeout: 60000 },
  async (t) => {
    const h = await harness(t);
    const run = await h.wake('Boil the kettle', (id) => [READ, KETTLE, outcome(id, 'wait')]);
    assert.match(
      h.results.find((r) => r.tool === 'home_assistant' && /needs_owner_approval/.test(r.text))!
        .text,
      /needs_owner_approval/,
    );
    assert.deepEqual(h.sent, [], 'nothing was sent while the card waits');
    assert.equal(pending(h, run.taskChatId).length, 1, 'one card is waiting');
    const card = pending(h, run.taskChatId)[0]!;
    assert.deepEqual(card.payload.args, KETTLE[1]);
    assert.ok(card.deadline > Date.now() + 6 * 86_400_000, 'it outlives the wake slice');
    assert.equal(h.runtime.workItems.outcomeFor(run.runId)!.outcome, 'wait', 'waiting is not done');

    const shown = (await h.runtime.snapshot(h.desk.id)).policyCards as {
      id: string;
      chatId: string;
    }[];
    assert.ok(
      shown.some((row) => row.id === card.id && row.chatId === h.desk.id),
      "the card shows in the bot's conversation",
    );
    assert.deepEqual(
      h.runtime.attention
        .pending()
        .filter((item) => item.target === `policy-${card.id}`)
        .map((item) => item.chatId),
      [h.desk.id],
      'and it waits on the row of the bot it belongs to',
    );

    h.runtime.store.db.prepare('UPDATE runs SET deadline=1').run();
    h.runtime.store.db.prepare('UPDATE action_continuations SET deadline=1').run();
    h.plans.set('Permission decision', [KETTLE, KETTLE, outcome(run.item.id, 'done')]);
    h.runtime.policy.decideCard(
      { id: card.id, fingerprint: card.fingerprint, decision: 'allow' },
      'owner',
    );
    await h.settle(() => h.sent.length > 0);
    assert.deepEqual(h.sent, [
      { path: '/api/services/switch/turn_on', body: { entity_id: 'switch.kettle' } },
    ]);
    assert.equal(h.runtime.policy.card(card.id)!.status, 'applied');
    await h.settle(() => h.runtime.store.slicesOf(run.runId)[1]?.status === 'completed');
    const [, resumed] = h.runtime.store.slicesOf(run.runId);
    assert.equal(resumed!.status, 'completed');
    assert.equal(h.sent.length, 1, 'the approval covers one send');
    assert.equal(resumed!.rootRunId, run.runId, 'the answer resumed the same root');
    const again = pending(h, run.taskChatId);
    assert.equal(again.length, 1, 'the repeat asks afresh');
    assert.notEqual(again[0]!.id, card.id);
  },
);

test(
  'Don’t run ends that branch with the card’s typed outcome and sends nothing',
  { timeout: 60000 },
  async (t) => {
    const h = await harness(t);
    const run = await h.wake('Boil the kettle', (id) => [READ, KETTLE, outcome(id, 'wait')]);
    const [card] = pending(h, run.taskChatId);
    h.plans.set('Permission decision', [outcome(run.item.id, 'wait')]);
    h.runtime.policy.decideCard(
      { id: card!.id, fingerprint: card!.fingerprint, decision: 'deny' },
      'owner',
    );
    const told = () =>
      h.runtime.store.db
        .prepare('SELECT status,content FROM action_continuations WHERE referenceId=?')
        .get(card!.id) as { status: string; content: string | null };
    await h.settle(
      () =>
        told().status === 'delivered' &&
        h.runtime.store.slicesOf(run.runId)[1]?.status === 'completed',
    );
    assert.equal(told().status, 'delivered');
    assert.match(told().content!, /"status":"denied"/);
    assert.deepEqual(
      h.runtime.store.slicesOf(run.runId).map((slice) => slice.status),
      ['completed', 'completed'],
      'the refusal resumed the waiting request and it ended',
    );
    assert.deepEqual(h.sent, []);
    assert.equal(h.runtime.policy.card(card!.id)!.status, 'denied');
    assert.notEqual(h.runtime.workItems.outcomeFor(run.runId)!.outcome, 'done');
  },
);

test(
  'a restart while the card waits keeps the card and the wait, and the answer still resumes the run',
  { timeout: 60000 },
  async (t) => {
    const h = await harness(t);
    const run = await h.wake('Boil the kettle', (id) => [READ, KETTLE, outcome(id, 'wait')]);
    const [card] = pending(h, run.taskChatId);
    await h.reopen();
    assert.equal(h.runtime.policy.card(card!.id)!.status, 'pending');
    assert.equal(
      h.runtime.store.db
        .prepare('SELECT status FROM action_continuations WHERE referenceId=?')
        .get(card!.id)!.status,
      'pending',
    );
    h.plans.set('Permission decision', [KETTLE, outcome(run.item.id, 'done')]);
    h.runtime.policy.decideCard(
      { id: card!.id, fingerprint: card!.fingerprint, decision: 'allow' },
      'owner',
    );
    await h.settle(() => h.sent.length > 0);
    assert.equal(h.sent.length, 1);
  },
);

test(
  'a schedule that wants a new destination queues the card in the bot’s conversation and resumes on approval',
  { timeout: 60000 },
  async (t) => {
    const h = await harness(t);
    const run = await h.due('Boil the kettle at six', () => [
      READ,
      KETTLE,
      [
        'run_outcome',
        { outcome: 'wait', reason: 'Waiting for the card', wakeAt: 4_102_444_800_000 },
      ],
    ]);
    assert.deepEqual(h.sent, []);
    const [card] = pending(h, run.taskChatId);
    assert.ok(card, 'the schedule queued one card');
    const shown = (await h.runtime.snapshot(h.desk.id)).policyCards as { id: string }[];
    assert.ok(shown.some((row) => row.id === card.id));
    h.runtime.store.db.prepare('UPDATE runs SET deadline=1').run();
    h.runtime.store.db.prepare('UPDATE action_continuations SET deadline=1').run();
    h.plans.set('Permission decision', [
      KETTLE,
      ['run_outcome', { outcome: 'done', reason: 'Sent', evidence: 'The kettle is on' }],
    ]);
    h.runtime.policy.decideCard(
      { id: card.id, fingerprint: card.fingerprint, decision: 'allow' },
      'owner',
    );
    await h.settle(() => h.sent.length > 0);
    assert.deepEqual(h.sent, [
      { path: '/api/services/switch/turn_on', body: { entity_id: 'switch.kettle' } },
    ]);
  },
);
