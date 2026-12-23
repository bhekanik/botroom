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
import { INITIATIVE_TOOLS } from '../../server/policy/initiative.ts';
import { Mandates } from '../../server/work/mandates.ts';
import type { Context } from '@earendil-works/chord/context';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { ScriptedCall } from '../support/run-tools-fixture.ts';

type Offering = {
  role: string;
  toolsAdded?: { name: string }[];
  toolsRemoved?: (string | { name: string })[];
};
type Request = {
  kind: 'person' | 'goal' | 'other';
  tools: string[];
  results: { tool: string; error: boolean; text: string }[];
};

const ctx = { signal: new AbortController().signal } as unknown as Context;
const ASK = 'Get three quotes for the boiler service. Ask quotes@example.com.';

function offeredTools(messages: readonly Offering[]) {
  const names = new Set<string>();
  for (const message of messages.filter((m) => m.role === 'system')) {
    for (const removed of message.toolsRemoved ?? [])
      names.delete(typeof removed === 'string' ? removed : removed.name);
    for (const added of message.toolsAdded ?? []) names.add(added.name);
  }
  return [...names].sort();
}

function models(requests: Request[]) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const messages = context.messages ?? [];
    const last = messages.findLastIndex((x) => x.role === 'user');
    const input = JSON.stringify(messages[last]?.content ?? '');
    const results = messages.slice(last + 1).filter((x) => x.role === 'toolResult');
    const kind = input.includes('Botroom goal run')
      ? 'goal'
      : input.includes('Get three quotes')
        ? 'person'
        : 'other';
    const texts = results.map((r) => JSON.stringify(r.content));
    requests.push({
      kind,
      tools: offeredTools(messages),
      results: results.map((r, i) => ({ tool: r.toolName, error: r.isError, text: texts[i]! })),
    });
    const opened = texts[0] ? /\\"id\\":\\"([0-9a-f-]{36})\\"/.exec(texts[0])?.[1] : undefined;
    const itemId = /Work item id: ([A-Za-z0-9_-]+)/.exec(input)?.[1];
    const plan: ScriptedCall[] =
      kind === 'person'
        ? [
            [
              'work_open',
              {
                title: 'Boiler quotes',
                doneWhen: 'Three written quotes are in',
                nextAction: 'Ask the companies',
                nextActionAt: Date.now() + 3_600_000,
                authority: 'act',
              },
            ],
            [
              'propose_goal',
              {
                workItemId: opened ?? 'missing',
                intent: 'Ask for quotes and chase them while you are away.',
                lines: [{ action: 'send', recipients: ['quotes@example.com'] }],
              },
            ],
          ]
        : kind === 'goal'
          ? [
              [
                'run_outcome',
                {
                  outcome: 'wait',
                  reason: 'Asked for the quotes',
                  waitingOn: 'The companies',
                  wakeAt: Date.now() + 3_600_000,
                  workItemId: itemId ?? 'missing',
                },
              ],
            ]
          : [];
    const next = plan[results.length];
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: next
        ? [{ type: 'toolCall', id: randomUUID(), name: next[0], arguments: next[1] }]
        : [{ type: 'text', text: kind === 'goal' ? 'Asked all three.' : 'On it.' }],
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

const requests: Request[] = [];
const dir = await mkdtemp(join(tmpdir(), 'goal-runs-'));
const runtime = await createRuntime(dir, {
  models: models(requests),
  modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
  keySecret: 'test-secret-that-is-long-enough-1234',
});
after(async () => {
  await runtime.close();
  await rm(dir, { recursive: true, force: true });
});

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 400 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(check(), what);
}
const db = runtime.store.db;
const mandates = new Mandates(db);
const due = (id: string) =>
  db.prepare('UPDATE work_items SET nextActionAt=? WHERE id=?').run(Date.now() - 1_000, id);
const goalRequests = () => requests.filter((r) => r.kind === 'goal' && !r.results.length).length;

test(
  "an approved goal wakes as a step of the person's request: same conversation and root, the request's tools, and the card's send",
  { timeout: 60000 },
  async () => {
    const bot = runtime.createBot(
      { name: 'Boiler PA', instructions: 'Personal assistant.' },
      'owner',
    );
    const desk = (await runtime.desks.ensure(bot.id, 'owner'))!;
    await (
      await runtime.submit(desk.id, ASK, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
    const proposed = requests
      .filter((r) => r.kind === 'person')
      .flatMap((r) => r.results)
      .find((r) => r.tool === 'propose_goal')!;
    assert.equal(proposed.error, false, proposed.text);
    const [card] = runtime.policy
      .cards(desk.id)
      .filter((c) => c.payload.kind === 'task' && c.status === 'pending');
    assert.ok(card, 'one goal card is waiting');
    const goal = card.payload.goal!;
    assert.deepEqual(
      [goal.title, goal.endsInDays, goal.spendLimitMicros],
      ['Boiler quotes', 7, 5_000_000],
    );
    const root = card.payload.rootRunId!;

    assert.throws(
      () =>
        runtime.policy.decideCard(
          {
            id: card.id,
            fingerprint: card.fingerprint,
            decision: 'allow',
            goal: { endsInDays: 9, spendLimitMicros: 2_000_000 },
          },
          'owner',
        ),
      /end the card offers/,
    );
    runtime.policy.decideCard(
      {
        id: card.id,
        fingerprint: card.fingerprint,
        decision: 'allow',
        goal: { endsInDays: 10, spendLimitMicros: 2_000_000 },
      },
      'owner',
    );
    const mandate = mandates.live(goal.workItemId)!;
    assert.equal(mandate.rootRunId, root);
    assert.equal(mandate.spendLimitMicros, 2_000_000);
    assert.ok(
      Math.abs(mandate.endsAt - (Date.now() + 10 * 86_400_000)) < 60_000,
      'ends in the ten days the person chose',
    );
    const sends = runtime.policy
      .capabilitiesFor('owner', bot.id)
      .filter((c) => c.scope.workItem === root);
    assert.equal(sends.length, 1);
    assert.ok(sends[0]!.expiresAt! <= mandate.endsAt, 'nothing the goal allowed outlives it');
    runtime.policy.endIdleTasks();
    runtime.policy.endIdleTasks();
    assert.equal(
      runtime.policy.capabilitiesFor('owner', bot.id).filter((c) => c.scope.workItem === root)
        .length,
      1,
      'a live goal keeps its request open',
    );

    await until(() => !runtime.store.run(desk.id), 'the request settles');
    db.prepare('UPDATE work_items SET nextActionAt=NULL WHERE id=?').run(goal.workItemId);
    await (
      await runtime.submit(desk.id, 'What is two plus two?', randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
    await until(() => !runtime.store.run(desk.id), 'the side answer settles');
    assert.equal(
      db
        .prepare('SELECT COUNT(*) AS n FROM work_item_nudges WHERE workItemId=?')
        .get(goal.workItemId)!.n,
      0,
      'a Goal returns through its finite Goal owner, not the side root',
    );
    assert.ok(
      Number(
        db.prepare('SELECT nextActionAt FROM work_items WHERE id=?').get(goal.workItemId)!
          .nextActionAt,
      ) <= Date.now(),
    );
    due(goal.workItemId);
    await runtime.wake.tick();
    assert.equal(goalRequests(), 1, 'one goal run');
    const step = requests.find((r) => r.kind === 'goal')!;
    for (const tool of ['sheet_create', 'gmail_send', 'propose_task_card'])
      if (runtime.appGuide().tools.includes(tool))
        assert.ok(step.tools.includes(tool), `${tool} is the request's, not filtered`);
    assert.ok(step.tools.length > INITIATIVE_TOOLS.length, 'a goal run is not an initiative run');
    const wake = db
      .prepare('SELECT status,runId,taskChatId FROM wake_runs WHERE workItemId=?')
      .get(goal.workItemId) as { status: string; runId: string; taskChatId: string };
    assert.equal(wake.taskChatId, desk.id, "it ran in the person's own conversation");
    assert.equal(
      runtime.store.db.prepare('SELECT rootRunId FROM runs WHERE id=?').get(wake.runId)!.rootRunId,
      root,
      "under the request's root",
    );
    assert.equal(
      wake.status,
      'recorded',
      'its reply is already in the conversation, so no wake result is posted',
    );
    assert.equal(runtime.wake.notifications(desk.id).length, 0);
    assert.equal(runtime.workItems.outcomeFor(wake.runId)!.outcome, 'wait');

    db.prepare(`INSERT INTO cost_events (id,at,account,botId,chatId,runId,source,kind,resource,quantity,amountMicros,currency,pricing,meta)
    VALUES (?,?,?,?,?,?,'openrouter','conversation','fixture','{}',?, 'USD','metered','{}')`).run(
      randomUUID(),
      Date.now(),
      'owner',
      bot.id,
      desk.id,
      wake.runId,
      2_500_000,
    );
    db.prepare("UPDATE work_items SET status='open',nextActionAt=NULL WHERE id=?").run(
      goal.workItemId,
    );
    await (
      await runtime.submit(
        desk.id,
        'Another side question: what is two plus two?',
        randomUUID(),
        null,
        {
          source: 'owner',
          words: 'person',
          account: 'owner',
        },
      )
    ).wait(ctx);
    await until(
      () => !runtime.store.run(desk.id),
      'the answer settles before the limited Goal returns',
    );
    assert.equal(
      db
        .prepare('SELECT COUNT(*) AS n FROM work_item_nudges WHERE workItemId=?')
        .get(goal.workItemId)!.n,
      0,
    );
    due(goal.workItemId);
    await runtime.wake.tick();
    assert.equal(goalRequests(), 1, 'over its limit the goal does not run');
    assert.equal(mandates.view(goal.workItemId)!.state, 'limit');
    const notices = (
      db
        .prepare(
          "SELECT payloadJson,workItemId FROM journal_entries WHERE chatId=? AND kind='outcome'",
        )
        .all(desk.id) as { payloadJson: string; workItemId: string | null }[]
    ).map((row) => ({
      text: JSON.parse(row.payloadJson).text as string,
      origin: JSON.parse(row.payloadJson).origin as string,
      workItemId: row.workItemId,
    }));
    assert.deepEqual(notices, [
      {
        text: 'Boiler PA reached the $2 limit for “Boiler quotes” and stopped.',
        origin: 'goal',
        workItemId: goal.workItemId,
      },
    ]);
    const card2 = runtime.policy.cards(desk.id).find((c) => c.id === card.id)!;
    assert.equal(card2.payload.goal!.state, 'limit', 'the settled card shows the goal is held');

    runtime.goalRuns.act('owner', goal.workItemId, 'raise');
    await until(() => goalRequests() === 2, 'allowing more starts the next step');
    assert.equal(mandates.live(goal.workItemId)!.spendLimitMicros, 7_500_000);

    assert.throws(
      () => runtime.goalRuns.act('account:someone-else', goal.workItemId, 'stop'),
      /not found/,
    );
    await until(() => !runtime.store.run(desk.id), 'the step settles');
    const stopped = runtime.goalRuns.act('owner', goal.workItemId, 'stop');
    assert.equal(stopped.state, 'ended');
    assert.equal(
      runtime.policy.capabilitiesFor('owner', bot.id).filter((c) => c.scope.workItem === root)
        .length,
      0,
      'Stop retires what the goal allowed',
    );
    due(goal.workItemId);
    await runtime.wake.tick();
    assert.equal(goalRequests(), 2, 'a stopped goal does not run again');
  },
);
