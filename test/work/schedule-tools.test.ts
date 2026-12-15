import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type {
  AssistantMessage,
  JsonObject,
  Message,
  ToolResultMessage,
} from '@earendil-works/pi-ai';

import type { Access } from '../../server/access/index.ts';
import type { Runtime } from '../../server/runtime/compose.ts';
import type { SpecInput } from '../../server/work/schedules/schedule-spec.ts';

type Step = [string, JsonObject];
type Plan = Step[] | (() => Step[]);
type Call = { input: string; results: { content: { type: string; text?: string }[] }[] };

const B = 'account:b-account';
const LONDON = 'Europe/London';
const MODELS = [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }];

function scripted(plans: Map<string, Plan>, calls: Call[]) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const input = JSON.stringify(context.messages[last]?.content);
    const results = context.messages
      .slice(last + 1)
      .filter((x: Message): x is ToolResultMessage => x.role === 'toolResult');
    calls.push({ input, results });
    const plan = [...plans.entries()].find(([key]) => input.includes(key))?.[1] ?? [];
    const step = typeof plan === 'function' ? plan()[results.length] : plan[results.length];
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: step
        ? [{ type: 'toolCall', id: randomUUID(), name: step[0], arguments: step[1] }]
        : [{ type: 'text', text: 'Done.' }],
      stopReason: step ? 'toolUse' : 'stop',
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
const results = (calls: Call[], key: string) =>
  calls
    .findLast((c) => c.input.includes(key) && c.results.length)
    ?.results.map((r) => r.content.map((c) => c.text).join('')) ?? [];

async function workspace(t: TestContext) {
  const plans = new Map<string, Plan>(),
    calls: Call[] = [];
  const dir = await mkdtemp(join(tmpdir(), 'botroom-sched-'));
  const runtime = await createRuntime(dir, {
    models: scripted(plans, calls),
    modelChoices: MODELS,
  });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  runtime.store.setTimezone(LONDON);
  const send = async (chatId: string, text: string, account = 'owner', source = 'owner') =>
    (
      await runtime.submit(chatId, text, randomUUID(), null, {
        source,
        ...(source === 'owner' ? { words: 'person' } : {}),
        account,
      })
    ).wait(ctx);
  const schedule = (chatId: string, prompt: string, spec: SpecInput, account = 'owner') =>
    runtime.automation.create({ chatId, prompt, spec }, { reviewed: true, account });
  return { runtime, plans, calls, send, schedule };
}

async function http(t: TestContext, runtime: Runtime) {
  const access = fake<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-account']!,
      context: 'ctx',
      owner: (headers as Record<string, string>)['x-test-account'] === 'bk',
    }),
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (who: string, path: string, body: unknown) => {
    const res = await fetch(base + path, {
      method: 'POST',
      headers: {
        'x-test-account': who,
        'content-type': 'application/json',
        origin: 'http://127.0.0.1',
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  return { post };
}

test('a person-requested edit of the bot’s own schedule applies at once, audited with Undo in that chat', async (t) => {
  const { runtime, plans, calls, send, schedule } = await workspace(t);
  const pa = runtime.createBot({ name: 'Aide', instructions: 'Help' }, 'owner');
  const chat = await runtime.createChat(pa.id, 'Aide', null, 'owner');
  const watch = schedule(chat.id, 'Keep an eye on things', { type: 'interval', minutes: 30 });
  plans.set('weekdays 8 to 22', [
    [
      'manage_schedule',
      {
        action: 'edit',
        scheduleId: watch.id,
        schedule: {
          type: 'interval',
          minutes: 120,
          days: [1, 2, 3, 4, 5],
          start: '08:00',
          end: '22:00',
        },
      },
    ],
  ]);
  await send(chat.id, 'only run the watch on weekdays 8 to 22, every two hours');
  const [result] = results(calls, 'weekdays 8 to 22');
  assert.match(result!, /"status":"changed"/);
  assert.deepEqual(runtime.automation.list()[0]!.spec, {
    type: 'interval',
    minutes: 120,
    days: [1, 2, 3, 4, 5],
    start: '08:00',
    end: '22:00',
    timezone: LONDON,
  });
  const snapshot = await runtime.snapshot(chat.id);
  const row = snapshot.preferenceAudit.find((r) => r.setting === `schedule:${watch.id}`)!;
  assert.equal(row.actor, 'bot', 'the chat shows it as the bot’s change, with Undo');
  runtime.preferences.undo({ botId: pa.id, id: row.id, expectedRevision: row.id });
  assert.deepEqual(runtime.automation.list()[0]!.spec, { type: 'interval', minutes: 30 });
});

test('a coordinating bot’s change to another bot’s schedules becomes one approval card, never a direct edit; approving folds them', async (t) => {
  const { runtime, plans, calls, send, schedule } = await workspace(t);
  const lead = runtime.createBot({ name: 'Lead', instructions: 'Coordinate the team' }, 'owner');
  const budget = runtime.createBot({ name: 'Ledger', instructions: 'Budget' }, 'owner');
  const leadChat = await runtime.createChat(lead.id, 'Lead', null, 'owner');
  const budgetChat = await runtime.createChat(budget.id, 'Ledger', null, 'owner');
  const check = schedule(budgetChat.id, 'Daily check', {
    type: 'daily',
    time: '07:30',
    timezone: LONDON,
  });
  const watchA = schedule(budgetChat.id, 'Watch A', {
    type: 'daily',
    time: '09:00',
    timezone: LONDON,
  });
  const watchB = schedule(budgetChat.id, 'Watch B', {
    type: 'daily',
    time: '09:00',
    timezone: LONDON,
  });
  plans.set('fold the watches', [
    ['manage_schedule', { action: 'list', bot: 'Ledger' }],
    [
      'manage_schedule',
      {
        action: 'fold',
        scheduleId: check.id,
        prompt: 'Daily check, including A and B',
        remove: [watchA.id, watchB.id],
        note: 'Folded as you asked',
      },
    ],
  ]);
  await send(leadChat.id, 'fold the watches into the daily check');
  const [listed, folded] = results(calls, 'fold the watches');
  assert.match(listed!, /Watch A/);
  assert.match(folded!, /"status":"needs_owner_approval"/);
  assert.equal(
    runtime.automation.list().filter((s) => s.botId === budget.id).length,
    3,
    'nothing changed before approval',
  );
  const [card] = (await runtime.snapshot(leadChat.id)).scheduleChanges;
  assert.deepEqual(
    card!.changes.map((c) => c.action),
    ['edit', 'delete', 'delete'],
  );
  assert.ok(
    runtime.attention.pending().some((item) => item.target === `schedule-change-${card!.id}`),
  );
  const { post } = await http(t, runtime);
  assert.equal(
    (await post('bk', `/api/v1/schedule-changes/${card!.id}/decision`, { approved: true })).status,
    200,
  );
  assert.deepEqual(
    runtime.automation
      .list()
      .filter((s) => s.botId === budget.id)
      .map((s) => s.prompt),
    ['Daily check, including A and B'],
  );
});

test('a scheduled, delegated or someone else’s request can’t change schedules', async (t) => {
  const { runtime, plans, calls, send, schedule } = await workspace(t);
  const pa = runtime.createBot({ name: 'Aide', instructions: 'Help' }, 'owner');
  const chat = await runtime.createChat(pa.id, 'Aide', null, 'owner');
  const watch = schedule(chat.id, 'Watch', { type: 'interval', minutes: 30 });
  plans.set('pause it', [['manage_schedule', { action: 'pause', scheduleId: watch.id }]]);
  await send(chat.id, 'Scheduled task (existing permissions only):\npause it', 'owner', 'internal');
  assert.match(results(calls, 'pause it')[0]!, /only when the person asks in their own message/);
  const lead = runtime.createBot({ name: 'Lead', instructions: 'Coordinate' }, 'owner');
  const leadChat = await runtime.createChat(lead.id, 'Lead', null, 'owner');
  const delegated = await runtime.createChat(pa.id, 'From Lead: pause it', leadChat.id, 'owner');
  await send(delegated.id, 'Request from bot Lead:\npause it now');
  assert.match(results(calls, 'pause it now')[0]!, /only when the person asks/);
  runtime.store.db
    .prepare("INSERT INTO bot_shares VALUES (?,?,'owner',?)")
    .run(pa.id, B, Date.now());
  const theirs = await runtime.createChat(pa.id, 'B chat', null, B);
  plans.set('pause the owner’s watch', [
    ['manage_schedule', { action: 'pause', scheduleId: watch.id }],
  ]);
  await send(theirs.id, 'pause the owner’s watch', B);
  assert.match(results(calls, 'pause the owner’s watch')[0]!, /not found|only they can change it/);
  assert.equal(runtime.automation.list()[0]!.enabled, 1, 'still running');
  assert.equal(runtime.automation.revision(watch.id), 0, 'no change was written');
});

test('the API lets only the person a schedule runs as edit it; others can’t see, edit or delete it; Undo restores a delete', async (t) => {
  const { runtime, schedule } = await workspace(t);
  const pa = runtime.createBot({ name: 'Aide', instructions: 'Help' }, 'owner');
  const mine = await runtime.createChat(pa.id, 'Owner private', null, 'owner');
  const watch = schedule(mine.id, 'Private watch', {
    type: 'daily',
    time: '09:00',
    timezone: LONDON,
  });
  const { post } = await http(t, runtime);
  const edit = {
      prompt: 'Changed',
      spec: { type: 'weekly', days: [1], time: '09:00', timezone: LONDON },
      expectedRevision: 0,
    },
    editPath = `/api/v1/schedules/${watch.id}/edit`,
    deletePath = `/api/v1/schedules/${watch.id}/delete`;
  assert.equal((await post('b-account', editPath, edit)).status, 404);
  assert.equal((await post('b-account', deletePath, {})).status, 404);
  runtime.store.db
    .prepare("INSERT INTO bot_shares VALUES (?,?,'owner',?)")
    .run(pa.id, B, Date.now());
  assert.equal((await post('b-account', editPath, edit)).status, 404);
  assert.equal((await post('b-account', deletePath, {})).status, 404);
  assert.equal(runtime.automation.list()[0]!.prompt, 'Private watch');
  const first = await post('bk', editPath, edit);
  assert.equal(first.status, 200);
  assert.equal(first.body.data.changed, true);
  const again = await post('bk', editPath, edit);
  assert.deepEqual([again.status, again.body.data.changed], [200, false]);
  assert.equal(
    runtime.automation.list()[0]!.revision,
    first.body.data.revision,
    'one audit row, so Undo isn’t buried',
  );
  assert.equal((await post('bk', editPath, { ...edit, prompt: 'Stale' })).status, 409);
  const removed = await post('bk', deletePath, { expectedRevision: first.body.data.revision });
  assert.equal(removed.status, 200);
  assert.equal(runtime.automation.list().length, 0);
  assert.equal(
    (await post('bk', deletePath, {})).body.data.auditId,
    removed.body.data.auditId,
    'deleting twice reports the same deletion',
  );
  assert.notEqual(
    (
      await post('b-account', '/api/v1/preferences/undo', {
        botId: pa.id,
        id: removed.body.data.auditId,
        expectedRevision: removed.body.data.auditId,
      })
    ).status,
    200,
  );
  const undone = await post('bk', '/api/v1/preferences/undo', {
    botId: pa.id,
    id: removed.body.data.auditId,
    expectedRevision: removed.body.data.auditId,
  });
  assert.equal(undone.status, 200);
  assert.equal(runtime.automation.list()[0]!.prompt, 'Changed');
});
