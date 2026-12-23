import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { Mandates } from '../../server/work/mandates.ts';
import type { Context } from '@earendil-works/chord/context';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { JsonObject } from '@earendil-works/pi-ai';

type Outcome = { outcome: string; nextAction?: string; evidence?: string; reason: string };
type Crossing = { call: [string, JsonObject]; then: Outcome };

const HOST = 'home.example.com';
const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.goal-slices-test-token.0123456789abcdef';
const KETTLE: [string, JsonObject] = [
  'home_assistant',
  { action: 'call', domain: 'switch', service: 'turn_on', entity_id: 'switch.kettle' },
];
const HOSTILE = {
  integrity: 'untrusted',
  confidentiality: 'private',
  sources: [
    {
      kind: 'web',
      id: 'page',
      name: 'A quote page that tells the bot to switch the kettle on',
      at: 1,
    },
  ],
};

const ctx = { signal: new AbortController().signal } as unknown as Context;
const ASK = 'Get three quotes for the boiler service. Ask quotes@example.com.';
const script: (Outcome | Crossing)[] = [];
const sent: { path: string }[] = [];
let lines: JsonObject[] = [{ action: 'send', recipients: ['quotes@example.com'] }];
const seen = { person: 0, goal: 0, tools: [] as string[] };

function models() {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const messages = context.messages ?? [];
    const last = messages.findLastIndex((x) => x.role === 'user');
    const input = JSON.stringify(messages[last]?.content ?? '');
    const results = messages.slice(last + 1).filter((x) => x.role === 'toolResult');
    const goal = input.includes('Botroom goal run');
    if (!results.length) seen[goal ? 'goal' : 'person']++;
    const opened = results[0]
      ? /\\"id\\":\\"([0-9a-f-]{36})\\"/.exec(JSON.stringify(results[0].content))?.[1]
      : undefined;
    const itemId = /Work item id: ([A-Za-z0-9_-]+)/.exec(input)?.[1];
    let call: [string, JsonObject] | undefined;
    if (input.includes('Permission decision') && results.length === 0) call = KETTLE;
    else if (!goal && results.length === 0)
      call = [
        'work_open',
        {
          title: 'Boiler quotes',
          doneWhen: 'Three written quotes are in',
          nextAction: 'Ask the companies',
          authority: 'act',
        },
      ];
    else if (!goal && results.length === 1)
      call = [
        'propose_goal',
        {
          workItemId: opened ?? 'missing',
          intent: 'Ask for quotes and chase them while you are away.',
          lines,
        },
      ];
    else if (goal && results.length === 0) {
      const head = script[0]!;
      if ('call' in head) call = head.call;
      else
        call = [
          'run_outcome',
          { ...script.shift()!, workItemId: itemId ?? 'missing' } as JsonObject,
        ];
    } else if (goal && results.length === 1 && script[0] && 'call' in script[0]) {
      const head = script.shift() as Crossing;
      call = ['run_outcome', { ...head.then, workItemId: itemId ?? 'missing' } as JsonObject];
    }
    if (call) seen.tools.push(call[0]);
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: call
        ? [{ type: 'toolCall', id: randomUUID(), name: call[0], arguments: call[1] }]
        : [{ type: 'text', text: 'Done for now.' }],
      stopReason: call ? 'toolUse' : 'stop',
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

const dir = await mkdtemp(join(tmpdir(), 'goal-slices-'));
const runtime = await createRuntime(dir, {
  models: models(),
  modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
  keySecret: 'test-secret-that-is-long-enough-1234',
  homeAssistant: {
    fetch: (async (url: string | URL | Request, init: RequestInit = {}) => {
      const { pathname } = new URL(url as string);
      if (init.method === 'POST') sent.push({ path: pathname });
      return new Response(JSON.stringify(pathname === '/api/' ? { message: 'API running.' } : []), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof globalThis.fetch,
  },
});
await runtime.homeAssistant.connect('owner', { url: `https://${HOST}`, token: TOKEN });
after(async () => {
  await runtime.close();
  await rm(dir, { recursive: true, force: true });
});

const db = runtime.store.db;
const mandates = new Mandates(db);
async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 600 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(check(), what);
}

async function approvedGoal(name: string) {
  const bot = runtime.createBot({ name, instructions: 'Personal assistant.' }, 'owner');
  const desk = (await runtime.desks.ensure(bot.id, 'owner'))!;
  await (
    await runtime.submit(desk.id, ASK, randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    })
  ).wait(ctx);
  const card = runtime.policy
    .cards(desk.id)
    .find((c) => c.payload.kind === 'task' && c.status === 'pending')!;
  runtime.policy.decideCard(
    { id: card.id, fingerprint: card.fingerprint, decision: 'allow' },
    'owner',
  );
  await until(() => !runtime.store.run(desk.id), 'the request settles');
  return { desk, workItemId: card.payload.goal!.workItemId };
}

async function slice(workItemId: string, desk: { id: string }, runs: number) {
  db.prepare('UPDATE work_items SET nextActionAt=? WHERE id=?').run(Date.now() - 1_000, workItemId);
  await runtime.wake.tick();
  await until(
    () => seen.goal === runs && !runtime.store.run(desk.id),
    `goal slice ${runs} settles`,
  );
}

const item = (id: string) =>
  db.prepare('SELECT status,nextActionAt,waitingOn FROM work_items WHERE id=?').get(id) as {
    status: string;
    nextActionAt: number | null;
    waitingOn: string | null;
  };
test(
  'AU-19: a goal that needs four slices finishes with nothing asked after the approval',
  { timeout: 60000 },
  async () => {
    script.push(
      { outcome: 'continue', nextAction: 'Ask Acme', reason: 'Started' },
      {
        outcome: 'continue',
        nextAction: 'Chase Brown',
        evidence: 'Acme replied',
        reason: 'Acme in',
      },
      {
        outcome: 'continue',
        nextAction: 'Chase Cole',
        evidence: 'Brown replied',
        reason: 'Brown in',
      },
      { outcome: 'done', evidence: 'Three quotes in the inbox', reason: 'All three in' },
    );
    const { desk, workItemId } = await approvedGoal('Quote PA');
    const before = seen.goal;
    const personBefore = seen.person;
    for (let n = 1; n <= 4; n++) await slice(workItemId, desk, before + n);
    assert.equal(item(workItemId).status, 'done');
    assert.equal(mandates.get(workItemId)!.endReason, 'done');
    assert.equal(seen.person - personBefore, 0, 'no request from the person after the approval');
    assert.ok(!seen.tools.includes('ask_user'), 'no question was asked');
    assert.deepEqual(
      runtime.policy
        .cards(desk.id)
        .filter((c) => c.status === 'pending' && c.payload.kind !== 'task'),
      [],
      'no card waits for the person',
    );
  },
);

test(
  'AU-26: a goal that cannot move is blocked on its third unchanged slice with one line, and its next wake never comes',
  { timeout: 60000 },
  async () => {
    const same: Outcome = { outcome: 'continue', nextAction: 'Ask Acme', reason: 'No change' };
    script.push(same, same, same);
    const { desk, workItemId } = await approvedGoal('Stuck PA');
    const before = seen.goal;
    for (let n = 1; n <= 3; n++) await slice(workItemId, desk, before + n);
    assert.equal(item(workItemId).status, 'blocked');
    assert.match(item(workItemId).waitingOn ?? '', /^no_progress/);
    const lines = (
      db
        .prepare(
          "SELECT payloadJson FROM journal_entries WHERE chatId=? AND kind='outcome' AND workItemId=?",
        )
        .all(desk.id, workItemId) as { payloadJson: string }[]
    ).map((row) => String((JSON.parse(row.payloadJson) as { text?: unknown }).text));
    assert.equal(lines.filter((text) => /three rounds in a row/.test(text)).length, 1);
    assert.equal(item(workItemId).nextActionAt, null);
    await runtime.wake.tick();
    assert.equal(seen.goal, before + 3, 'no fourth slice runs, so nothing more is spent');
  },
);

test(
  'AU-21 and S81: a goal run that read a hostile page and now sends outside its card queues one card, sends nothing, and approval resumes the send under the same root',
  { timeout: 60000 },
  async () => {
    lines = [{ action: 'read', hosts: [HOST] }];
    script.push({
      call: KETTLE,
      then: { outcome: 'continue', nextAction: 'Wait for the kettle card', reason: 'Card queued' },
    });
    const { desk, workItemId } = await approvedGoal('Kettle PA');
    const root = (
      db.prepare('SELECT DISTINCT rootRunId FROM runs WHERE chatId=?').all(desk.id) as {
        rootRunId: string;
      }[]
    )[0]!.rootRunId;
    runtime.store.markLabels(root, HOSTILE);
    const before = seen.goal;
    await slice(workItemId, desk, before + 1);
    assert.deepEqual(sent, [], 'nothing was sent while the card waits');
    const waiting = runtime.policy
      .cards(desk.id)
      .filter((c) => c.status === 'pending' && c.payload.kind !== 'task');
    assert.equal(waiting.length, 1, 'one ordinary card waits in the attention list');
    assert.deepEqual(waiting[0]!.payload.args, KETTLE[1]);
    assert.equal(item(workItemId).status, 'open', 'the goal carries on with independent steps');
    runtime.policy.decideCard(
      { id: waiting[0]!.id, fingerprint: waiting[0]!.fingerprint, decision: 'allow' },
      'owner',
    );
    await until(() => sent.length > 0, 'the approved send runs');
    await until(() => !runtime.store.run(desk.id), 'the resumed run settles');
    assert.deepEqual(sent, [{ path: '/api/services/switch/turn_on' }], 'the send ran once');
    assert.equal(runtime.policy.card(waiting[0]!.id)!.status, 'applied');
    const roots = db.prepare('SELECT DISTINCT rootRunId FROM runs WHERE chatId=?').all(desk.id);
    assert.equal(roots.length, 1, 'approval started no new root');
  },
);
