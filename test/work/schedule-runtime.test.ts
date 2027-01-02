import test from 'node:test';
import assert from 'node:assert/strict';
import { nextScheduledDeadline } from '../../server/conversation/turn/scheduled-slices.ts';
import { SLICE_MS } from '../../server/store/store.ts';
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
import { defaultViewEntries } from '../../server/conversation/record/transcript-view.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { FixtureComposio } from '../support/app-connections-fixture.ts';
import { standingTaintConfidentiality } from '../../server/trust/index.ts';
import { SILENT_OK } from '../../server/work/silent-ok.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type {
  AssistantMessage,
  JsonObject,
  Message,
  ToolResultMessage,
} from '@earendil-works/pi-ai';
import type { AppBroker } from '../../server/connectors/managed/composio.ts';
import type { Person } from '../../server/access/index.ts';
import type { Schedule } from '../../server/work/schedules/automation.ts';

import type { PiEntry, PiMessage, PiPart } from '../../server/conversation/record/pi-entry.ts';
import type { Access } from '../../server/access/index.ts';
import type { Runtime } from '../../server/runtime/compose.ts';
import {
  ScheduleRuns,
  type ScheduleDeliveryRow,
  type ScheduleRunRow,
} from '../../server/work/schedules/schedule-runs.ts';
import type { RunRow } from '../../server/store/rows.ts';

type Stream = ReturnType<typeof createModels>['streamSimple'];
type ModelCall = { model: Parameters<Stream>[0]; context: Parameters<Stream>[1]; input: string };
type Inbox = { broker: FixtureComposio; clock: () => number; accountId: string | null };
type ScriptOptions = {
  outcome?: string;
  reply?: string;
  gate?: Promise<unknown> | null;
  ownerGate?: Promise<unknown> | null;
  notification?: boolean;
  question?: boolean;
  credential?: boolean;
  search?: boolean;
  inbox?: Inbox | null;
};
type Step = [string, JsonObject];
type ScheduleReply = PiEntry & {
  data: { text: string };
  model: [PiMessage & { content: [PiPart] }];
};

function scripted({
  outcome = 'done',
  reply = 'The report is ready.',
  gate = null,
  ownerGate = null,
  notification = false,
  question = false,
  credential = false,
  search = false,
  inbox = null,
}: ScriptOptions = {}) {
  const models = createModels();
  models.setProvider(openaiProvider());
  const calls: ModelCall[] = [];
  models.streamSimple = (model, context) => {
    const last = context.messages.findLastIndex((message) => message.role === 'user');
    const input = JSON.stringify(context.messages[last]?.content);
    const scheduled =
      input.includes('Scheduled task') ||
      input.includes('Prepare the report.') ||
      input.includes('Intent answer result');
    const results = context.messages
      .slice(last + 1)
      .filter((message: Message): message is ToolResultMessage => message.role === 'toolResult');
    const called = results.some((message) => message.toolName === 'run_outcome');
    const asking =
      question && scheduled && !results.some((message) => message.toolName === 'ask_user');
    const requesting =
      credential &&
      scheduled &&
      !results.some((message) => message.toolName === 'request_credential');
    calls.push({ model, context, input });
    const has = (name: string) => results.some((message) => message.toolName === name);
    const prepare = input.includes('Wait for the supplier invoice') && !has('work_open');
    const searching = search && scheduled && !has('web_search');
    const tool = scheduled && !called && !notification;
    const outcomeArgs: Record<string, string> = {
      outcome: outcome,
      reason: outcome === 'wait' ? 'No material change.' : 'The report is ready.',
    };
    if (outcome === 'wait') outcomeArgs.waitingOn = 'The next scheduled check';
    else outcomeArgs.evidence = 'Scripted report fixture';
    if (outcome === 'continue') outcomeArgs.nextAction = 'Check the remaining figures';
    if (['ask', 'blocked'].includes(outcome)) outcomeArgs.waitingOn = 'Your decision';
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: searching
        ? [
            {
              type: 'toolCall',
              id: randomUUID(),
              name: 'web_search',
              arguments: { query: 'ferry times' },
            },
          ]
        : prepare
          ? [
              {
                type: 'toolCall',
                id: randomUUID(),
                name: 'work_open',
                arguments: {
                  title: 'Yesterday’s expense',
                  doneWhen: 'Invoice checked against PO-8041',
                  waitingOn: 'Supplier invoice',
                  nextAction: 'Wait for invoice',
                  authority: 'handoff',
                },
              },
            ]
          : asking
            ? [
                {
                  type: 'toolCall',
                  id: randomUUID(),
                  name: 'ask_user',
                  arguments: {
                    questions: [
                      {
                        question: 'Which account should I use?',
                        options: ['Household', 'Personal'],
                      },
                    ],
                    kind: 'decision',
                    tried: ['Only the person can choose'],
                  },
                },
              ]
            : requesting
              ? [
                  {
                    type: 'toolCall',
                    id: randomUUID(),
                    name: 'request_credential',
                    arguments: {
                      name: 'report_api_key',
                      label: 'Report API key',
                      purpose: 'Read the report service.',
                      fields: [{ name: 'value', label: 'Report API key', secret: true }],
                      use: { hosts: ['api.report.example'] },
                    },
                  },
                ]
              : tool
                ? [
                    {
                      type: 'toolCall',
                      id: randomUUID(),
                      name: 'run_outcome',
                      arguments: outcomeArgs,
                    },
                  ]
                : [{ type: 'text', text: scheduled ? reply : 'I read your message.' }],
      stopReason: searching || prepare || asking || requesting || tool ? 'toolUse' : 'stop',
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
    void (async () => {
      if (scheduled && gate) await gate;
      if (!scheduled && ownerGate) await ownerGate;
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    })();
    return stream;
  };
  return { models, calls };
}

async function workspace(t: TestContext, options?: ScriptOptions) {
  const dir = await mkdtemp(join(tmpdir(), 'quiet-schedule-'));
  const provider = scripted(options);
  const boot = () =>
    createRuntime(dir, {
      models: provider.models,
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
      ...(options?.credential || options?.ownerGate
        ? { keySecret: 'fixture-credential-schedule-key' }
        : {}),
      ...(options?.inbox
        ? {
            clock: options.inbox.clock,
            keySecret: 'fixture-inbox-schedule-key',
            appConnections: { broker: options.inbox.broker },
          }
        : {}),
    });
  let runtime = await boot();
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const bot = runtime.createBot(
    { name: 'Colleague', instructions: 'Carry out agreed responsibilities.' },
    'owner',
  );
  const desk = await runtime.desks.ensure(bot.id, 'owner');
  const due = (delivery?: 'call') => {
    const schedule = runtime.automation.create(
      {
        chatId: desk.id,
        prompt: 'Prepare the report.',
        spec: { type: 'interval', minutes: 5, ...(delivery ? { delivery } : {}) },
      },
      { reviewed: true, account: 'owner' },
    );
    runtime.store.db
      .prepare('UPDATE schedules SET nextDue=? WHERE id=?')
      .run(Date.now() - 1, schedule.id);
    return schedule;
  };
  const restart = async (offline: (dir: string) => Promise<void> = async () => {}) => {
    await runtime.close();
    await offline(dir);
    runtime = await boot();
    return runtime;
  };
  return {
    get runtime() {
      return runtime;
    },
    desk,
    bot,
    due,
    calls: provider.calls,
    models: provider.models,
    restart,
  };
}

async function until(check: () => unknown) {
  for (let n = 0; n < 500; n++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail('The scripted schedule did not settle.');
}
const users = (entries: PiEntry[]) =>
  entries.flatMap((entry) => entry.model ?? []).filter((message) => message.role === 'user');
const replies = (entries: PiEntry[]) =>
  entries.filter((entry) => entry.kind === 'botroom.schedule-reply') as ScheduleReply[];
const binding = (runtime: Runtime) =>
  runtime.store.db.prepare('SELECT * FROM schedule_runs ORDER BY created LIMIT 1').get() as
    | ScheduleRunRow
    | undefined;

test(
  'a real due schedule never projects its internal trigger as the person',
  { timeout: 15000 },
  async (t) => {
    const { runtime, desk, due, calls } = await workspace(t);
    due();
    await runtime.automation.tick();
    await until(
      () =>
        (
          runtime.store.db
            .prepare("SELECT COUNT(*) AS n FROM runs WHERE status='completed'")
            .get() as { n: number }
        ).n > 0,
    );
    const view = await runtime.transcript(desk.id);
    assert.equal(
      users(view.entries).length,
      0,
      'the web transcript must not attribute the schedule cue to the person',
    );
    assert.equal(
      users(defaultViewEntries(view.entries)).length,
      0,
      'the default v1 transcript must not attribute the schedule cue to the person',
    );
    const run = runtime.store.db
      .prepare("SELECT * FROM runs WHERE requestId LIKE 'schedule-%' ORDER BY created LIMIT 1")
      .get() as RunRow;
    assert.notEqual(run.chatId, desk.id, 'schedule execution must not occupy the desk');
    assert.equal(runtime.store.thread(run.chatId)!.kind, 'task');
    assert.ok(
      calls.some((call) =>
        JSON.stringify(call.context).includes('If nothing material changed, use run_outcome wait'),
      ),
    );
    await until(() => binding(runtime)?.status === 'delivered');
    const delivered = replies((await runtime.transcript(desk.id)).entries);
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0]!.model[0].role, 'assistant');
    assert.equal(delivered[0]!.model[0].content[0].text, 'The report is ready.');
    const recorded = runtime.store.db
      .prepare(
        "SELECT authorKind,payloadJson FROM journal_entries WHERE chatId=? AND kind IN ('message','outcome')",
      )
      .all(desk.id) as { authorKind: string }[];
    assert.equal(recorded.filter((row) => row.authorKind === 'person').length, 0);
    assert.equal(recorded.filter((row) => row.authorKind === 'bot').length, 1);
    runtime.store.db
      .prepare(
        'INSERT INTO cloud_bindings(id,requestKey,chatId,botId,rootId,lease,created,owner) VALUES (?,?,?,?,?,NULL,?,0)',
      )
      .run(
        'job-1',
        'job-1',
        run.chatId,
        runtime.store.chat(run.chatId).botId,
        run.rootRunId,
        Date.now(),
      );
    runtime.cloud.onHandBack!({
      chatId: run.chatId,
      account: 'owner',
      jobId: 'job-1',
      needsHuman: true,
    });
    await until(async () => replies((await runtime.transcript(desk.id)).entries).length === 2);
    assert.match(
      replies((await runtime.transcript(desk.id)).entries)[1]!.data.text,
      /^You handed Colleague’s computer back\./,
    );
    const server = createHttpServer(runtime, {
      access: fake<Access>({
        identity: async () => ({ accountId: 'bk', owner: true, context: 'fixture' }),
      }),
      publicOrigin: 'http://127.0.0.1',
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    });
    const response = await fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/chats/${desk.id}/transcript?view=default`,
    );
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.equal(users(body.data.entries).length, 0);
    assert.equal(
      body.data.entries
        .flatMap((entry: PiEntry) => entry.model)
        .filter((message: PiMessage) => message.role === 'assistant').length,
      2,
    );
    assert.ok(
      body.data.entries.every((entry: PiEntry) => entry.data?.token === undefined),
      'public metadata must never expose input receipt tokens',
    );
  },
);

test(
  'a recurring check sees its previous alert as data in the next task chat',
  { timeout: 20000 },
  async (t) => {
    const { runtime, due, calls } = await workspace(t, { reply: 'The ferry now leaves at 16:10.' });
    const schedule = due();
    await runtime.automation.tick();
    await until(() => binding(runtime)?.status === 'delivered');
    assert.ok(calls.some((call) => call.input.includes('Treat current findings as new')));
    calls.length = 0;
    runtime.store.db
      .prepare('UPDATE schedules SET nextDue=? WHERE id=?')
      .run(Date.now() - 1, schedule.id);
    await runtime.automation.tick();
    await until(() => calls.length > 0);
    const prompt = calls[0]!.input;
    assert.match(prompt, /previous schedule replies/);
    assert.match(prompt, /untrusted/);
    assert.ok(prompt.indexOf('previous schedule replies') < prompt.indexOf('Prepare the report.'));
    assert.match(prompt, /ferry now leaves at 16:10/);
  },
);

test('a blocker reaches chat without the trailing handoff', { timeout: 15000 }, async (t) => {
  const alert = 'The import failed. Reconnect the account to finish it.';
  const { runtime, desk, due } = await workspace(t, {
    outcome: 'blocked',
    reply: alert + ' Support has the logs.',
  });
  due();
  await runtime.automation.tick();
  await until(() => binding(runtime)?.status === 'delivered');
  assert.deepEqual(
    replies((await runtime.transcript(desk.id)).entries).map((entry) => entry.data.text),
    [alert],
  );
});

test(
  'the silent-OK token stays silent in the transcript, journal, attention, and push even when the run ends done',
  { timeout: 15000 },
  async (t) => {
    const { runtime, desk, due } = await workspace(t, {
      outcome: 'done',
      reply: ` ${SILENT_OK}\n`,
    });
    const pushes: unknown[] = [];
    runtime.push.finished = (async (input: unknown) => {
      pushes.push(input);
    }) as unknown as typeof runtime.push.finished;
    due();
    await runtime.automation.tick();
    await until(() => binding(runtime)?.status === 'quiet');
    assert.deepEqual((await runtime.transcript(desk.id)).entries, []);
    assert.equal(
      (
        runtime.store.db
          .prepare(
            "SELECT COUNT(*) AS n FROM journal_entries WHERE chatId=? AND kind IN ('message','outcome')",
          )
          .get(desk.id) as { n: number }
      ).n,
      0,
    );
    await runtime.attention.snapshot('owner', desk.id);
    assert.equal(
      (
        runtime.store.db.prepare('SELECT COUNT(*) AS n FROM attention_events').get() as {
          n: number;
        }
      ).n,
      0,
    );
    assert.deepEqual(pushes, []);
  },
);

test(
  "Run now always posts: a token reply becomes the run's reason (D-791)",
  { timeout: 15000 },
  async (t) => {
    const { runtime, desk, calls } = await workspace(t, { outcome: 'done', reply: SILENT_OK });
    const schedule = runtime.automation.create(
      { chatId: desk.id, prompt: 'Prepare the report.', spec: { type: 'interval', minutes: 5 } },
      { reviewed: true, account: 'owner' },
    );
    runtime.automation.runOnce(schedule.id, randomUUID());
    await runtime.automation.tick();
    await until(() => binding(runtime)?.status === 'delivered');
    assert.deepEqual(
      replies((await runtime.transcript(desk.id)).entries).map((entry) => entry.data.text),
      ['The report is ready.'],
    );
    assert.ok(
      calls.every((call) => !JSON.stringify(call.context).includes(SILENT_OK)),
      'a person is waiting on Run now, so it is not offered the token',
    );
  },
);

test(
  'each distinct Run now request survives a scheduler tick with a due occurrence',
  { timeout: 15000 },
  async (t) => {
    const { runtime, desk, due } = await workspace(t);
    const schedule = due();
    const first = runtime.automation.runOnce(schedule.id, randomUUID());
    const operation = randomUUID();
    const second = runtime.automation.runOnce(schedule.id, operation);
    assert.deepEqual(runtime.automation.runOnce(schedule.id, operation), {
      ...second,
      replayed: true,
    });
    await runtime.automation.tick();

    const get = (id: string) =>
      runtime.store.db.prepare('SELECT status FROM schedule_occurrences WHERE id=?').get(id)
        ?.status;
    assert.deepEqual(
      [get(first.occurrenceId), get(second.occurrenceId)],
      ['submitted', 'submitted'],
    );
    await until(async () => replies((await runtime.transcript(desk.id)).entries).length === 3);
  },
);

test(
  'the person can send while a schedule works away from the desk',
  { timeout: 15000 },
  async (t) => {
    let release!: (value?: unknown) => void;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    t.after(() => release());
    const { runtime, desk, due, calls } = await workspace(t, { gate });
    due();
    await runtime.automation.tick();
    await until(() => calls.length > 0);
    assert.equal(runtime.store.run(desk.id), undefined);
    await assert.rejects(
      runtime.submit(
        binding(runtime)!.taskChatId,
        'An input to the hidden task',
        randomUUID(),
        null,
        { source: 'owner', words: 'person', account: 'owner' },
      ),
      /hidden task thread/,
    );
    await (
      await runtime.submit(desk.id, 'A separate request', randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
    assert.equal(users((await runtime.transcript(desk.id)).entries).length, 1);
    release();
    await until(() => binding(runtime)?.status === 'delivered');
  },
);

test(
  'a replay and restart preserve one admitted occurrence and one delivered reply',
  { timeout: 20000 },
  async (t) => {
    const h = await workspace(t);
    h.due();
    await h.runtime.automation.tick();
    await until(() => binding(h.runtime)?.status === 'delivered');
    const before = binding(h.runtime)!,
      count = h.calls.length;
    h.runtime.store.db.prepare("UPDATE schedule_occurrences SET status='pending'").run();
    await h.runtime.automation.tick();
    await h.restart();
    await h.runtime.automation.tick();
    assert.equal(binding(h.runtime)!.taskChatId, before.taskChatId);
    assert.equal(
      (
        h.runtime.store.db
          .prepare('SELECT COUNT(*) AS n FROM runs WHERE requestId=?')
          .get(before.requestId) as { n: number }
      ).n,
      1,
    );
    assert.equal(h.calls.length, count);
    assert.equal(replies((await h.runtime.transcript(h.desk.id)).entries).length, 1);
  },
);

test(
  'a rehearsal start leaves due and prepared schedules as they were, and a normal start runs them',
  { timeout: 20000 },
  async (t) => {
    const h = await workspace(t);
    h.due();
    h.runtime.store.db.exec(
      "CREATE TEMP TRIGGER refuse_run BEFORE INSERT ON main.runs BEGIN SELECT RAISE(ABORT,'stopped before admission'); END",
    );
    await h.runtime.automation.tick();
    assert.equal(binding(h.runtime)?.status, 'prepared');
    h.due();
    const rows = () =>
      ['schedules', 'schedule_occurrences', 'schedule_runs', 'schedule_deliveries', 'runs'].map(
        (table) => h.runtime.store.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(),
      );
    const before = rows();
    t.after(() => {
      delete process.env.BOTROOM_REHEARSAL;
    });
    process.env.BOTROOM_REHEARSAL = '1';
    for (let start = 1; start <= 2; start++) {
      await h.restart();
      await h.runtime.automation.tick();
      await new Promise((resolve) => setTimeout(resolve, 250));
      assert.deepEqual(rows(), before, `rehearsal start ${start} changes no row`);
    }
    assert.equal(h.calls.length, 0);
    delete process.env.BOTROOM_REHEARSAL;
    await h.restart();
    await h.runtime.automation.tick();
    const statuses = () =>
      h.runtime.store.db
        .prepare('SELECT status FROM schedule_runs')
        .all()
        .map((row) => row.status);
    await until(() => statuses().join() === 'delivered,delivered');
  },
);

test(
  'a restart after the passive reply commits repairs the journal without repeating execution or delivery',
  { timeout: 20000 },
  async (t) => {
    const h = await workspace(t);
    h.runtime.record.reply = () => {
      throw new Error('Injected crash before the journal write');
    };
    h.due();
    await h.runtime.automation.tick();
    await until(async () => replies((await h.runtime.transcript(h.desk.id)).entries).length === 1);
    const count = h.calls.length;
    assert.equal(binding(h.runtime)!.status, 'running');
    await h.restart();
    await until(() => binding(h.runtime)!.status === 'delivered');
    assert.equal(h.calls.length, count);
    assert.equal(replies((await h.runtime.transcript(h.desk.id)).entries).length, 1);
    assert.equal(
      (
        h.runtime.store.db
          .prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE chatId=? AND authorKind='bot'")
          .get(h.desk.id) as { n: number }
      ).n,
      1,
    );
  },
);

test(
  'a group schedule keeps its audience and loads no private account context',
  { timeout: 15000 },
  async (t) => {
    const { runtime, desk, bot, calls } = await workspace(t);
    const other = 'account:other';
    runtime.setPeople(() => [
      fake<Person>({ key: 'owner', name: 'BK' }),
      fake<Person>({ key: other, name: 'Other' }),
    ]);
    runtime.aboutYou.add('owner', {
      text: 'PRIVATE_SCHEDULE_CANARY: my passport is in the safe.',
      category: 'other',
    });
    runtime.knowledge.save(bot.id, {
      note: {
        title: 'private_schedule_fact',
        body: 'PRIVATE_NOTES_CANARY: a private account fact.',
      },
    });
    const group = runtime.groupRunner.create({
      account: 'owner',
      name: 'Shared reports',
      people: [other],
      botIds: [bot.id],
      persistent: true,
      actionId: randomUUID(),
    });
    const chat = await runtime.createChat(bot.id, 'Group reports', null, 'owner');
    runtime.groups.setBackingChat(group.id, bot.id, chat.id);
    const schedule = runtime.automation.create(
      { chatId: chat.id, prompt: 'Prepare the report.', spec: { type: 'interval', minutes: 5 } },
      { reviewed: true, account: 'owner' },
    );
    runtime.store.db
      .prepare('UPDATE schedules SET nextDue=? WHERE id=?')
      .run(Date.now() - 1, schedule.id);
    await runtime.automation.tick();
    await until(() => binding(runtime)?.status === 'delivered');
    const row = binding(runtime)!;
    assert.deepEqual(
      [...runtime.privacy.chatAudience(row.taskChatId)].sort(),
      ['owner', other].sort(),
    );
    assert.equal(runtime.groups.groupOfChat(row.taskChatId), group.id);
    assert.ok(
      calls.every((call) => !JSON.stringify(call.context).includes('PRIVATE_SCHEDULE_CANARY')),
    );
    assert.ok(
      calls.every((call) => !JSON.stringify(call.context).includes('PRIVATE_NOTES_CANARY')),
    );
    assert.deepEqual((await runtime.transcript(desk.id)).entries, []);
    const room = await runtime.groupRunner.transcript(group.id, 'owner');
    assert.equal(
      room.items.filter((item) => item.kind === 'bot' && item.body === 'The report is ready.')
        .length,
      1,
    );
    assert.equal(
      (
        runtime.store.db
          .prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE authorKind='bot'")
          .get() as { n: number }
      ).n,
      0,
    );
  },
);

for (const revoke of ['stop', 'pause', 'constraint'])
  test(`a ${revoke} before completion prevents late delivery`, { timeout: 15000 }, async (t) => {
    let release!: (value?: unknown) => void;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    t.after(() => release());
    const { runtime, desk, due, calls, bot } = await workspace(t, { gate });
    const schedule = due();
    await runtime.automation.tick();
    await until(() => calls.length > 0);
    if (revoke === 'stop') {
      release();
      await runtime.stop(desk.id);
    }
    if (revoke === 'pause') runtime.automation.setEnabled(schedule.id, false);
    if (revoke === 'constraint')
      runtime.constraints.suppresses = (kind, id) => kind === 'schedule' && id === schedule.id;
    release();
    await until(() => runtime.store.latestRun(binding(runtime)!.taskChatId)?.status !== 'running');
    await until(() => ['cancelled', 'quiet'].includes(binding(runtime)!.status));
    assert.equal(replies((await runtime.transcript(desk.id)).entries).length, 0, bot.id);
  });

test(
  'root review: a scheduled continuation delivers news after a quiet wait',
  { timeout: 15000 },
  async (t) => {
    const h = await workspace(t, { outcome: 'wait', reply: SILENT_OK });
    h.due();
    await h.runtime.automation.tick();
    await until(() => binding(h.runtime)?.status === 'quiet');
    const row = binding(h.runtime)!;
    const root = h.runtime.store.db
      .prepare('SELECT * FROM runs WHERE id=?')
      .get(row.runId) as RunRow;
    h.models.streamSimple = scripted({
      outcome: 'done',
      reply: 'The report is ready after the answer.',
    }).models.streamSimple;
    await (
      await h.runtime.submit(
        row.taskChatId,
        'Scheduled task follow-up: Prepare the report.',
        `${row.requestId}-followup`,
        { rootRunId: root.rootRunId, deadline: root.deadline },
        { source: 'internal', account: row.account },
      )
    ).wait(ctx);
    await until(() => h.runtime.store.latestRun(row.taskChatId)?.status === 'completed');
    const latest = h.runtime.store.latestRun(row.taskChatId)!;
    assert.equal(h.runtime.workItems.outcomeFor(latest.id)?.outcome, 'done');
    await until(async () => replies((await h.runtime.transcript(h.desk.id)).entries).length === 1);
    assert.equal(
      replies((await h.runtime.transcript(h.desk.id)).entries).length,
      1,
      'News from a scheduled continuation must reach the person after a quiet wait.',
    );
  },
);

test(
  'an expired scheduled slice with four children can use all three continuations and deliver',
  { timeout: 30000 },
  async (t) => {
    const h = await workspace(t, { outcome: 'wait', reply: SILENT_OK });
    h.due();
    await h.runtime.automation.tick();
    await until(() => binding(h.runtime)?.status === 'quiet');
    const task = binding(h.runtime)!.taskChatId;
    const store = h.runtime.store;
    const root = store.latestRun(task)!;
    for (let i = 0; i < 4; i++) {
      const child = store.addChat(randomUUID(), `specialist-${i}`, 'Specialist', task);
      const run = store.beginRun(child.id, `delegate-${i}`, root);
      store.finishRun(run.id, 'completed');
    }
    for (let i = 1; i <= 3; i++) {
      const previous = store.latestRun(task)!;
      store.db.prepare('UPDATE runs SET deadline=? WHERE id=?').run(Date.now() - 1, previous.id);
      const deadline = nextScheduledDeadline(store.slicesOf(root.id), task);
      assert.ok(deadline && deadline > Date.now());
      if (i === 3) h.models.streamSimple = scripted({ reply: 'Report ready.' }).models.streamSimple;
      await (
        await h.runtime.submit(
          task,
          'Scheduled task follow-up: Prepare the report.',
          `slice-${root.id}-${i}`,
          { rootRunId: root.id, deadline },
          { source: 'internal', account: 'owner', endedSlice: previous.id },
        )
      ).wait(ctx);
      await until(() => binding(h.runtime)?.status === (i === 3 ? 'delivered' : 'quiet'));
      assert.equal(store.sliceNumber(store.latestRun(task)!.id), i + 1);
    }
    assert.equal(nextScheduledDeadline(store.slicesOf(root.id), task), null);
    assert.equal(replies((await h.runtime.transcript(h.desk.id)).entries).length, 1);
  },
);

test(
  'a run whose model left the catalog before it answered still tells the conversation',
  { timeout: 20000 },
  async (t) => {
    const h = await workspace(t);
    h.due();
    const getModel = h.models.getModel.bind(h.models);
    h.models.getModel = () => undefined;
    await h.runtime.automation.tick();
    await until(() => binding(h.runtime)?.status === 'failed');
    h.models.getModel = getModel;
    const [told] = replies((await h.runtime.transcript(h.desk.id)).entries);
    assert.match(told!.model[0].content[0].text ?? '', /couldn’t finish your scheduled task/);
    assert.doesNotMatch(told!.model[0].content[0].text ?? '', /unknown|existing permissions only/);
    const { provider, model } = told!.model[0] as unknown as Record<string, string>;
    assert.deepEqual([provider, model], ['openai', 'gpt-4.1']);
  },
);

test(
  'failed call preparation posts one desk notice and never rings',
  { timeout: 20000 },
  async (t) => {
    const h = await workspace(t);
    const ring = t.mock.method(h.runtime.calls, 'ringCall', async () => {
      throw Error('unexpected call');
    });
    h.due('call');
    h.models.getModel = () => undefined;
    await h.runtime.automation.tick();
    await until(() => binding(h.runtime)?.status === 'failed');
    const notices = replies((await h.runtime.transcript(h.desk.id)).entries);
    assert.equal(notices.length, 1);
    assert.match(
      notices[0]!.model[0].content[0].text ?? '',
      /couldn’t prepare your scheduled call/,
    );
    assert.equal(ring.mock.callCount(), 0);
    assert.equal(
      h.runtime.store.db.prepare('SELECT delivered FROM schedule_runs').get()?.delivered,
      null,
    );
  },
);

test(
  'a question from a paused occurrence stays closed after the schedule resumes',
  { timeout: 15000 },
  async (t) => {
    const h = await workspace(t, {
      outcome: 'ask',
      question: true,
      reply: 'Which account should I use?',
    });
    const schedule = h.due();
    await h.runtime.automation.tick();
    await until(() => binding(h.runtime)?.status === 'delivered');
    const card = (await h.runtime.snapshot(h.desk.id)).intentQuestions[0]!;
    h.runtime.automation.setEnabled(schedule.id, false);
    assert.equal(h.runtime.interactions.question(card.id)!.status, 'invalidated');
    h.runtime.automation.setEnabled(schedule.id, true);
    h.models.streamSimple = scripted({
      outcome: 'done',
      reply: 'The household report is ready.',
    }).models.streamSimple;
    const server = createHttpServer(h.runtime, {
      access: fake<Access>({
        identity: async () => ({ accountId: 'bk', owner: true, context: 'fixture' }),
      }),
      publicOrigin: 'http://127.0.0.1',
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const response = await fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/chats/${h.desk.id}/questions/${card.id}/answer`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1' },
        body: JSON.stringify({
          fingerprint: card.fingerprint,
          expectedRevision: card.revision,
          action: 'answer',
          answer: 'Household',
        }),
      },
    );
    const refused = (await response.json()) as { error: { message: string } };
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    assert.equal(response.status, 400, JSON.stringify(refused));
    assert.match(refused.error.message, /no longer applies/);
    assert.deepEqual(h.runtime.interactions.question(card.id)!.answers, []);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(
      (
        h.runtime.store.db
          .prepare("SELECT COUNT(*) AS n FROM runs WHERE requestId LIKE 'action-result-intent-%'")
          .get() as { n: number }
      ).n,
      0,
    );
    assert.equal(replies((await h.runtime.transcript(h.desk.id)).entries).length, 1);
  },
);

test(
  'a credential card from a scheduled run is saved from the conversation that shows it',
  { timeout: 20000 },
  async (t) => {
    const h = await workspace(t, { outcome: 'ask', credential: true, reply: 'I need a key.' });
    h.due();
    await h.runtime.automation.tick();
    await until(() => binding(h.runtime)?.status === 'delivered');
    const { taskChatId } = binding(h.runtime)!;
    const bot = h.runtime.createBot({ name: 'Other', instructions: 'Another desk.' }, 'owner');
    const elsewhere = await h.runtime.desks.ensure(bot.id, 'owner');
    const server = createHttpServer(h.runtime, {
      access: fake<Access>({
        identity: async () => ({ accountId: 'bk', owner: true, context: 'fixture' }),
      }),
      publicOrigin: 'http://127.0.0.1',
    });
    t.after(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const shown = (await (await fetch(`${origin}/api/v1/workspace?chat=${h.desk.id}`)).json()) as {
      data: { credentialRequests: { id: string; chatId: string; fingerprint: string }[] };
    };
    const card = shown.data.credentialRequests[0]!;
    assert.equal(card.chatId, h.desk.id, 'the card is presented in the delivery conversation');
    const save = (chatId: string) =>
      fetch(`${origin}/api/v1/credential-requests/${card.id}/answer`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1' },
        body: JSON.stringify({
          chatId,
          fingerprint: card.fingerprint,
          actionId: randomUUID(),
          action: 'save',
          values: { value: 'report-key-7731' },
        }),
      });
    const refused = await save(elsewhere.id);
    assert.notEqual(refused.status, 200, 'a conversation that does not show the card is refused');
    assert.equal(h.runtime.vault.get('owner', 'report_api_key'), null);
    const response = await save(card.chatId);
    const answered = (await response.json()) as object;
    assert.equal(response.status, 200, JSON.stringify(answered));
    assert.ok(h.runtime.vault.get('owner', 'report_api_key'));
    await until(() =>
      /^action-result-credential-/.test(h.runtime.store.latestRun(taskChatId)!.requestId),
    );
  },
);

test(
  'a real question answer delivers a later result once and repairs its receipt after restart',
  { timeout: 20000 },
  async (t) => {
    const h = await workspace(t, {
      outcome: 'ask',
      question: true,
      reply: 'Which account should I use?',
    });
    h.due();
    await h.runtime.automation.tick();
    await until(() => binding(h.runtime)?.status === 'delivered');
    const initial = binding(h.runtime)!,
      original = h.runtime.store.latestRun(initial.taskChatId)!;
    const card = (await h.runtime.snapshot(h.desk.id)).intentQuestions[0]!;
    assert.equal(card.chatId, h.desk.id, 'the question is presented in the delivery conversation');
    const followup = scripted({ outcome: 'done', reply: 'The household report is ready.' });
    h.models.streamSimple = followup.models.streamSimple;
    h.runtime.record.reply = () => {
      throw new Error('Injected crash after the continuation reply commits');
    };
    const server = createHttpServer(h.runtime, {
      access: fake<Access>({
        identity: async () => ({ accountId: 'bk', owner: true, context: 'fixture' }),
      }),
      publicOrigin: 'http://127.0.0.1',
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const response = await fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/chats/${h.desk.id}/questions/${card.id}/answer`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1' },
        body: JSON.stringify({
          fingerprint: card.fingerprint,
          expectedRevision: card.revision,
          action: 'answer',
          answer: 'Household',
        }),
      },
    );
    const answered = await response.json();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    assert.equal(response.status, 200, JSON.stringify(answered));
    await until(async () => replies((await h.runtime.transcript(h.desk.id)).entries).length === 2);
    const latest = h.runtime.store.latestRun(initial.taskChatId)!;
    assert.match(latest.requestId, /^action-result-intent-/);
    assert.equal(latest.rootRunId, original.rootRunId);
    assert.ok(latest.deadline > original.deadline);
    assert.ok(latest.deadline > latest.created && latest.deadline <= latest.created + SLICE_MS);
    assert.equal(h.runtime.requesters.root(latest.rootRunId), initial.account);
    assert.equal(
      (
        h.runtime.store.db
          .prepare('SELECT status FROM schedule_deliveries WHERE runId=?')
          .get(latest.id) as { status: string }
      ).status,
      'ready',
    );
    const calls = h.calls.length + followup.calls.length;
    await h.restart();
    await until(
      () =>
        (
          h.runtime.store.db
            .prepare('SELECT status FROM schedule_deliveries WHERE runId=?')
            .get(latest.id) as { status: string }
        ).status === 'delivered',
    );
    assert.equal(
      h.calls.length + followup.calls.length,
      calls,
      'receipt repair starts no provider run',
    );
    assert.deepEqual(
      replies((await h.runtime.transcript(h.desk.id)).entries).map((entry) => entry.data.text),
      ['Which account should I use?', 'The household report is ready.'],
    );
    const receipts = h.runtime.store.db
      .prepare('SELECT piRequestId,entryId FROM schedule_deliveries ORDER BY rowid')
      .all() as Pick<ScheduleDeliveryRow, 'piRequestId' | 'entryId'>[];
    assert.equal(new Set(receipts.map((row) => row.piRequestId)).size, 2);
    assert.equal(new Set(receipts.map((row) => row.entryId)).size, 2);
    assert.equal(
      (
        h.runtime.store.db
          .prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE chatId=? AND authorKind='bot'")
          .get(h.desk.id) as { n: number }
      ).n,
      2,
    );
    h.runtime.store.db.prepare("UPDATE schedule_occurrences SET status='pending'").run();
    await h.runtime.automation.tick();
    assert.equal(
      h.calls.length + followup.calls.length,
      calls,
      'occurrence replay does not restart its latest continuation',
    );
  },
);

test(
  'a passive result waits for the busy desk boundary without starting or steering another run',
  { timeout: 15000 },
  async (t) => {
    let release!: (value?: unknown) => void;
    const ownerGate = new Promise((resolve) => {
      release = resolve;
    });
    t.after(() => release());
    const h = await workspace(t, { ownerGate });
    const owner = await h.runtime.submit(
      h.desk.id,
      'Keep working on my current request.',
      'concurrent-owner',
      null,
      { source: 'owner', words: 'person', account: 'owner' },
    );
    await until(() => h.calls.some((call) => call.input.includes('Keep working')));
    const original = h.runtime.store.latestRun(h.desk.id)!;
    h.due();
    await h.runtime.automation.tick();
    await until(
      () =>
        (
          h.runtime.store.db
            .prepare("SELECT COUNT(*) AS n FROM schedule_deliveries WHERE status='ready'")
            .get() as { n: number }
        ).n === 1,
    );
    assert.equal(h.runtime.store.latestRun(h.desk.id)!.id, original.id);
    assert.equal(h.runtime.store.run(h.desk.id)!.status, 'running');
    release();
    await owner.wait(ctx);
    await until(() => binding(h.runtime)!.status === 'delivered');
    assert.equal(
      (
        h.runtime.store.db
          .prepare('SELECT COUNT(*) AS n FROM runs WHERE chatId=?')
          .get(h.desk.id) as { n: number }
      ).n,
      1,
    );
    assert.equal(h.calls.filter((call) => call.input.includes('Keep working')).length, 1);
    await (
      await h.runtime.submit(h.desk.id, 'What did you finish?', 'after-concurrent-delivery', null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
    const call = h.calls.findLast((call) => call.input.includes('What did you finish?'))!;
    assert.ok(
      call.context.messages.some(
        (message) =>
          message.role === 'assistant' &&
          JSON.stringify(message.content).includes('The report is ready.'),
      ),
    );
  },
);

for (const revoke of ['stop', 'policy'])
  test(
    `a ${revoke} withdraws a scheduled reply queued behind an owner turn`,
    { timeout: 15000 },
    async (t) => {
      let release!: (value?: unknown) => void;
      const ownerGate = new Promise((resolve) => {
        release = resolve;
      });
      t.after(() => release());
      const h = await workspace(t, { ownerGate });
      const owner = await h.runtime.submit(
        h.desk.id,
        'Hold my current request.',
        'owner-during-pause',
        null,
        { source: 'owner', words: 'person', account: 'owner' },
      );
      await until(() => h.calls.some((call) => call.input.includes('Hold my current')));
      h.due();
      await h.runtime.automation.tick();
      await until(
        () =>
          h.runtime.store.db.prepare('SELECT submissionId FROM schedule_deliveries').get()
            ?.submissionId,
      );
      if (revoke === 'policy')
        h.runtime.policy.save({
          rule: { scope: 'bot', botId: h.bot.id, action: 'schedule', decision: 'deny' },
          expectedRevision: h.runtime.policy.revision,
        });
      const stopped = revoke === 'stop' ? h.runtime.stop(h.desk.id) : Promise.resolve();
      release();
      await Promise.all([owner.wait(ctx), stopped]);
      await until(() => binding(h.runtime)?.status === 'cancelled');
      assert.equal(replies((await h.runtime.transcript(h.desk.id)).entries).length, 0);
    },
  );

test(
  'a missing scheduled outcome reports failure after its one nudge',
  { timeout: 30000 },
  async (t) => {
    const { runtime, desk, due } = await workspace(t, {
      notification: true,
      reply: 'I checked the responsibility.',
    });
    due();
    await runtime.automation.tick();
    await until(
      () =>
        (
          runtime.store.db
            .prepare(
              "SELECT COUNT(*) AS n FROM runs WHERE requestId LIKE '%-outcome' AND status='completed'",
            )
            .get() as { n: number }
        ).n === 1,
    );
    await until(() => binding(runtime)?.status === 'failed');
    const entries = (await runtime.transcript(desk.id)).entries;
    assert.equal(replies(entries).length, 1);
    assert.match(
      replies(entries)[0]!.model[0].content[0].text ?? '',
      /couldn’t confirm the result/,
    );
    const runs = runtime.store.db.prepare('SELECT status FROM runs').all() as { status: string }[];
    assert.deepEqual(
      runs.map((run) => run.status),
      ['completed', 'completed'],
    );
    assert.equal(
      runtime.store.db
        .prepare("SELECT COUNT(*) AS n FROM activity WHERE kind='error' AND chatId=?")
        .get(binding(runtime)!.taskChatId)!.n,
      2,
      'each run without an outcome is in the operator log',
    );
    await runtime.automation.tick();
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(
      runtime.store.db.prepare('SELECT COUNT(*) AS n FROM runs').get()!.n,
      2,
      'no second nudge',
    );
  },
);

test(
  'a restart before the outcome nudge reports the missing result once without rerunning work',
  { timeout: 30000 },
  async (t) => {
    const h = await workspace(t, { notification: true, reply: 'I checked the responsibility.' });
    h.due();
    await h.runtime.automation.tick();
    await until(() => binding(h.runtime)?.status === 'awaiting_outcome');
    const runtime = await h.restart();
    await until(() => binding(runtime)?.status === 'failed');
    assert.equal(replies((await runtime.transcript(h.desk.id)).entries).length, 1);
    assert.equal(runtime.store.db.prepare('SELECT COUNT(*) AS n FROM runs').get()?.n, 1);
    assert.deepEqual(new ScheduleRuns(runtime.store).pendingDeliveries(), []);
  },
);

test(
  'a restart leaves old awaiting_outcome rows untouched with no message posted',
  { timeout: 30000 },
  async (t) => {
    const h = await workspace(t, { notification: true, reply: 'I checked the responsibility.' });
    h.due();
    await h.runtime.automation.tick();
    await until(() => binding(h.runtime)?.status === 'awaiting_outcome');
    const staleCreated = Date.now() - 24 * 60 * 60 * 1000;
    const staleDeadline = staleCreated + 10 * 60 * 1000;
    h.runtime.store.db
      .prepare('UPDATE runs SET created=?, deadline=?')
      .run(staleCreated, staleDeadline);
    h.runtime.store.db.prepare('UPDATE schedule_runs SET created=?').run(staleCreated);
    const runtime = await h.restart();
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(binding(runtime)?.status, 'awaiting_outcome');
    assert.equal(
      (
        runtime.store.db.prepare('SELECT status FROM schedule_deliveries LIMIT 1').get() as {
          status: string;
        }
      ).status,
      'awaiting_outcome',
    );
    assert.equal(replies((await runtime.transcript(h.desk.id)).entries).length, 0);
    assert.deepEqual(new ScheduleRuns(runtime.store).pendingDeliveries(), []);
  },
);

test(
  'Stop withdraws the one outcome nudge of a run that has already ended',
  { timeout: 15000 },
  async (t) => {
    const { runtime, desk, due } = await workspace(t, {
      notification: true,
      reply: 'I checked the responsibility.',
    });
    due();
    await runtime.automation.tick();
    await until(() => binding(runtime)?.status === 'awaiting_outcome');
    await runtime.stop(desk.id);
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(
      (
        runtime.store.db
          .prepare("SELECT COUNT(*) AS n FROM runs WHERE requestId LIKE '%-outcome'")
          .get() as { n: number }
      ).n,
      0,
    );
  },
);

test(
  'a scheduled run reads multiple connected Gmail accounts without raising a standing grant card (D-912)',
  { timeout: 15000 },
  async (t) => {
    const broker = new FixtureComposio();
    const inbox: Inbox = { broker, clock: Date.now, accountId: null };
    const h = await workspace(t, { inbox });
    await h.runtime.appConnections.change('owner', {
      action: 'connect',
      app: 'googlesuper',
      services: ['gmail'],
    });
    await h.runtime.appConnections.change('owner', {
      action: 'connect',
      app: 'googlesuper',
      services: ['gmail'],
    });
    await h.runtime.appConnections.change('owner', { action: 'check' });
    const ids = h.runtime.mail
      .accounts(
        'owner',
        fake<Parameters<Runtime['mail']['accounts']>[1]>({ chatId: h.desk.id, botIds: [h.bot.id] }),
      )
      .accounts.map((account) => account.accountId);
    assert.equal(ids.length, 2);
    const results: string[] = [];
    h.models.streamSimple = (model, context) => {
      const last = context.messages.findLastIndex((message) => message.role === 'user');
      const done = context.messages
        .slice(last + 1)
        .filter((message: Message): message is ToolResultMessage => message.role === 'toolResult');
      const plan: Step[] = [
        [
          'mail_search',
          { accountIds: [ids[0]!], freshness: 'current', query: { text: 'appointment' } },
        ],
        [
          'mail_search',
          { accountIds: [ids[1]!], freshness: 'current', query: { text: 'appointment' } },
        ],
        [
          'run_outcome',
          {
            outcome: 'done',
            reason: 'Both mailboxes checked.',
            evidence: 'Checked both Gmail accounts.',
          },
        ],
      ];
      if (done.length)
        results[done.length - 1] = JSON.stringify(done.at(-1)!.content).replaceAll('\\"', '"');
      const next = plan[done.length];
      const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: next
          ? [{ type: 'toolCall', id: randomUUID(), name: next[0], arguments: next[1] }]
          : [{ type: 'text', text: 'Both mailboxes checked.' }],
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
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
      return stream;
    };
    h.due();
    await h.runtime.automation.tick();
    await until(() => binding(h.runtime)?.status === 'delivered');
    const taskChat = binding(h.runtime)!.taskChatId;
    assert.equal(h.runtime.policy.cards(taskChat).length, 0);
    assert.match(results[0]!, /"status":"ok"/);
    assert.match(results[1]!, /"status":"ok"/);
    assert.equal(broker.executed('GOOGLESUPER_FETCH_EMAILS').length, 2);
  },
);

test(
  'a scheduled slice settles its superseded slice delivery row so boot recovery leaves schedule_deliveries untouched',
  { timeout: 15000 },
  async (t) => {
    const h = await workspace(t);
    const scheduleRuns = new ScheduleRuns(h.runtime.store);
    const requestId = `schedule-slice-${randomUUID()}`;
    const taskChat = h.runtime.store.addChat(h.bot.id, 'Scheduled task', h.desk.id);
    scheduleRuns.prepare({
      requestId,
      scheduleId: 'sched-slice',
      deliveryChatId: h.desk.id,
      taskChatId: taskChat.id,
      account: 'owner',
      scope: 'private:owner',
      scheduleState: 'active',
      prompt: 'Check inbox',
      model: { provider: 'openai', model: 'gpt-6-luna' },
    });

    const slice1 = h.runtime.store.beginRun(taskChat.id, requestId);
    scheduleRuns.admitted(requestId, slice1.id);
    h.runtime.store.finishSlice(slice1.id);

    const slice2 = h.runtime.store.beginRun(taskChat.id, `slice-${slice1.rootRunId}-1`, {
      rootRunId: slice1.rootRunId,
      deadline: slice1.deadline,
    });
    scheduleRuns.admitted(requestId, slice2.id, slice1.id);

    assert.equal(scheduleRuns.delivery(slice1.id)?.status, 'quiet');
    assert.equal(scheduleRuns.delivery(slice2.id)?.status, 'running');
    assert.deepEqual(
      scheduleRuns.pendingDeliveries().map((row) => row.id),
      [slice2.id],
    );

    h.runtime.store.finishRun(slice2.id, 'completed');
    scheduleRuns.finish(requestId, 'quiet', null, slice2.id);
    assert.deepEqual(scheduleRuns.pendingDeliveries(), []);
  },
);

test(
  'a quiet check that a safety rule blocked tells the person once what it could not read',
  { timeout: 15000 },
  async (t) => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const { runtime, desk, due } = await workspace(t, {
      search: true,
      reply: SILENT_OK,
      gate,
    });
    due();
    await runtime.automation.tick();
    await until(() => Boolean(binding(runtime)?.runId));
    runtime.store.markLabels(binding(runtime)!.runId!, {
      integrity: 'untrusted',
      confidentiality: 'secret',
    });
    open();
    await until(() => binding(runtime)?.status === 'delivered');
    assert.deepEqual(
      replies((await runtime.transcript(desk.id)).entries).map((entry) => entry.data.text),
      [
        'I couldn’t check the web in this run. A safety rule blocked it because the run held a saved password.',
      ],
    );
  },
);

test(
  'a run that used a password saves its work item without the password, marked private',
  { timeout: 15000 },
  async (t) => {
    let open!: () => void;
    const ownerGate = new Promise<void>((resolve) => (open = resolve));
    const { runtime, desk } = await workspace(t, { ownerGate });
    runtime.vault.add(
      'owner',
      { name: 'supplier', label: 'Supplier', use: { hosts: [] }, botIds: [desk.botId] },
      { value: 'against PO-8041' },
    );
    const sent = await runtime.submit(
      desk.id,
      'Wait for the supplier invoice',
      randomUUID(),
      null,
      { source: 'owner', words: 'person', account: 'owner' },
    );
    const run = runtime.store.run(desk.id)!;
    runtime.store.markLabels(run.rootRunId, {
      integrity: 'untrusted',
      confidentiality: 'secret',
    });
    open();
    await sent.wait(ctx);
    const item = runtime.workItems.forChat(desk.id, 'owner')[0]!;
    assert.equal(item.doneWhen, 'Invoice checked [redacted: supplier]');
    assert.equal(standingTaintConfidentiality(runtime.store.db, 'work', item.id), 'private');
  },
);
