import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { calculateCost } from '@earendil-works/pi-ai';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { scheduledMessagePrompt } from '../../server/work/silent-ok.ts';
import { LADDER } from '../../server/doctor/doctor.ts';
import { untimed } from '../fixtures/untimed.ts';
import { fakeOpenRouter, KEY_A } from '../support/openrouter-fixture.ts';
import { GROK } from '../support/delegation-fixture.ts';
import { v1 } from '../support/v1-data.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { AssistantMessage, Usage } from '@earendil-works/pi-ai';
import type { Access } from '../../server/access/index.ts';

import type { Doctor, DoctorCaseRow } from '../../server/doctor/index.ts';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';
import type { BotRow, ChatRow } from '../../server/store/index.ts';
import type { PiEntryData } from '../../server/conversation/record/pi-entry.ts';
import type { Step } from '../support/delegation-fixture.ts';

const B = 'account:b-account';
type Choice = NonNullable<RuntimeOptions['modelChoices']>[number];
const ASTRA: Choice = {
  provider: 'openai',
  id: 'gpt-6-astra',
  name: 'GPT-6 Astra',
  input: ['text', 'image'],
};
const SOL: Choice = {
  provider: 'openai',
  id: 'gpt-6-sol',
  name: 'GPT-6 Sol',
  input: ['text', 'image'],
};
const PLAN = 'The model gpt-6-astra is not included in your plan.';
const REFUSAL = 'Blocked by the provider content policy.';
const MIN = 60_000;
const HOUR = 3600_000;
const TASK_BODY =
  /Request from bot [^:]+:\n<teammate_request [^>]*>\n([\s\S]*?)\n<\/teammate_request>/;

type ModelCall = { provider: string; id: string; input: string; step: number };
type Script = { current: (call: ModelCall) => Step | undefined };
function scripted(calls: ModelCall[], script: Script) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.setProvider(openrouterProvider());
  m.streamSimple = (model, context, options = {}) => {
    context = { ...context, messages: untimed(context.messages) };
    const stream = createAssistantMessageEventStream();
    const usage: Usage = {
      input: 10,
      output: 5,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 15,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    const base = {
      role: 'assistant' as const,
      api: model.api,
      provider: model.provider,
      model: model.id,
      timestamp: Date.now(),
    };
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const raw = context.messages[last]?.content;
    const input =
      typeof raw === 'string'
        ? raw
        : (raw || [])
            .filter((c) => c.type === 'text')
            .map((c) => c.text)
            .join('\n');
    const step = context.messages.slice(last + 1).filter((x) => x.role === 'toolResult').length;
    const call: ModelCall = { provider: model.provider, id: model.id, input, step };
    calls.push(call);
    const plan = script.current(call) ?? { text: 'Done.' };
    calculateCost(model, usage);
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: { ...base, content: [], stopReason: 'stop', usage } });
      if (plan.hang) {
        const aborted = () => {
          const message: AssistantMessage = { ...base, content: [], stopReason: 'aborted', usage };
          stream.push({ type: 'error', reason: 'aborted', error: message });
          stream.end(message);
        };
        if (options.signal?.aborted) aborted();
        else options.signal?.addEventListener('abort', aborted, { once: true });
        return;
      }
      if (plan.error) {
        const message: AssistantMessage = {
          ...base,
          content: [],
          stopReason: 'error',
          errorMessage: plan.error,
          usage,
        };
        stream.push({ type: 'error', reason: 'error', error: message });
        stream.end(message);
        return;
      }
      const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
        ...base,
        usage,
        content: plan.tool
          ? [{ type: 'toolCall', id: randomUUID(), name: plan.tool[0], arguments: plan.tool[1] }]
          : [{ type: 'text', text: plan.text! }],
        stopReason: plan.tool ? 'toolUse' : 'stop',
      };
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}

async function build() {
  const pairs: Record<string, Pair> = {};
  const calls: ModelCall[] = [],
    script: Script = { current: () => undefined },
    clock = { t: Date.now() };
  const dir = await mkdtemp(join(tmpdir(), 'botroom-doctor-handoff-'));
  const original = { log: console.log, error: console.error, warn: console.warn };
  for (const name of ['log', 'error', 'warn'] as const) console[name] = () => {};
  const open = () =>
    createRuntime(dir, {
      models: scripted(calls, script),
      modelChoices: [ASTRA, SOL],
      keySecret: 'test-secret-that-is-long-enough-1234',
      openrouter: { fetch: fakeOpenRouter().fetch },
      doctor: { now: () => clock.t, tickMs: 3_600_000, scanMs: 3_600_000 },
    });
  const h: {
    dir: string;
    calls: ModelCall[];
    script: Script;
    clock: { t: number };
    sends: Map<string, { target: string; task: string }>;
    failing: Map<string, string>;
    hanging: Set<string>;
    tooled: Set<string>;
    runtime: Awaited<ReturnType<typeof open>>;
    baseScript?: Script['current'];
    close?: () => Promise<void>;
  } = {
    dir,
    calls,
    script,
    clock,
    sends: new Map(),
    failing: new Map(),
    hanging: new Set(),
    tooled: new Set(),
    runtime: await open(),
  };
  script.current = (call) => {
    const task = TASK_BODY.exec(call.input)?.[1];
    if (task !== undefined) {
      if (h.hanging.has(task)) return { hang: true };
      if (h.tooled.has(task) && h.failing.has(task))
        return call.step === 0 ? { tool: ['list_bots', {}] } : { error: h.failing.get(task) };
      return h.failing.has(task) ? { error: h.failing.get(task) } : undefined;
    }
    const send = h.sends.get(call.input);
    return send && call.step === 0
      ? { tool: ['message_bot', { bot: send.target, message: send.task }] }
      : undefined;
  };
  h.baseScript = script.current;
  const access = fake<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-account']!,
      context: 'ctx',
      owner: (headers as Record<string, string>)['x-test-account'] === 'owner',
    }),
  });
  const server = createHttpServer(h.runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  h.close = async () => {
    Object.assign(console, original);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await h.runtime.close();
    await rm(dir, { recursive: true, force: true });
  };
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const as = (who: string) => ({
    post: async (path: string, body: unknown) => {
      const res = await viaV1(url, path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-account': who },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: v1(path, await res.json()) };
    },
    get: async (path: string) =>
      v1(path, await (await viaV1(url, path, { headers: { 'x-test-account': who } })).json()),
  });
  Object.assign(h, {
    url,
    owner: as('owner'),
    partner: as('b-account'),
    send: async (account: string, chatId: string, text: string) =>
      (
        await h.runtime.submit(chatId, text, randomUUID(), null, {
          source: 'owner',
          words: 'person',
          account,
        })
      ).wait(ctx),
    pair(account = 'owner') {
      return (pairs[account] ??= freshPair(h, account));
    },
    reset() {
      h.script.current = h.baseScript!;
      h.calls.length = 0;
      h.clock.t = Date.now();
      for (const map of [h.sends, h.failing, h.hanging, h.tooled]) map.clear();
      for (const method of ['check', 'supersedeHandoffs', 'discoverHandoff', 'settle'] as const)
        delete (h.runtime.doctor as Partial<Doctor>)[method];
      h.runtime.store.db
        .prepare(
          "UPDATE doctor_cases SET status='superseded', nextAt=NULL WHERE status IN ('waiting','retrying')",
        )
        .run();
    },
  });
  return h as typeof h & {
    close: () => Promise<void>;
    baseScript: Script['current'];
    url: string;
    owner: ReturnType<typeof as>;
    partner: ReturnType<typeof as>;
    send: (account: string, chatId: string, text: string) => Promise<unknown>;
    pair(account?: string): Pair;
    reset(): void;
  };
}
type Household = Awaited<ReturnType<typeof build>>;
type Pair = { sender: BotRow; target: BotRow };
type Run = ReturnType<typeof runsOf>[number];
const freshPair = (h: Pick<Household, 'runtime'>, account = 'owner') => ({
  sender: h.runtime.createBot(
    { name: `Sender${randomUUID().slice(0, 4)}`, provider: 'openai', model: 'gpt-6-astra' },
    account,
  ),
  target: h.runtime.createBot(
    { name: `Target${randomUUID().slice(0, 4)}`, provider: 'openai', model: 'gpt-6-astra' },
    account,
  ),
});
async function household(t: TestContext) {
  const h = await build();
  t.after(h.close);
  return h;
}
let sharedHousehold: ReturnType<typeof build> | null = null;
after(async () => {
  if (sharedHousehold) await (await sharedHousehold).close();
});
async function shared() {
  sharedHousehold ??= build();
  const h = await sharedHousehold;
  h.reset();
  return h;
}
const until = async <T>(check: () => T | Promise<T>, ms = 4000) => {
  for (let i = 0; i < ms / 5 && !(await check()); i++)
    await new Promise((resolve) => setTimeout(resolve, 5));
  return check();
};
const db = (h: Household) => h.runtime.store.db;
const runsOf = (h: Household, chatId: string) =>
  db(h)
    .prepare(
      'SELECT id, requestId, rootRunId, status, created, deadline FROM runs WHERE chatId=? ORDER BY created, rowid',
    )
    .all(chatId) as {
    id: string;
    requestId: string;
    rootRunId: string;
    status: string;
    created: number;
    deadline: number;
  }[];
const settled = (h: Household, chatId: string) => until(() => !h.runtime.store.run(chatId));
const casesOf = (h: Household, chatId: string) =>
  db(h)
    .prepare('SELECT * FROM doctor_cases WHERE chatId=? ORDER BY created, rowid')
    .all(chatId) as DoctorCaseRow[];
const caseOf = (h: Household, chatId: string) => casesOf(h, chatId).at(-1);
const eventsOf = (h: Household, caseId: string) =>
  (
    db(h)
      .prepare('SELECT type, detail FROM doctor_events WHERE caseId=? ORDER BY id')
      .all(caseId) as { type: string; detail: string }[]
  ).map((row) => ({ type: row.type, ...JSON.parse(row.detail) }));
const typesOf = (h: Household, caseId: string) => eventsOf(h, caseId).map((event) => event.type);
const delegatedOf = (h: Household, rootId: string, botId: string) =>
  h.runtime.store.chats().find((c) => c.parentId === rootId && c.botId === botId);
const failureRows = async (h: Household, chatId: string) =>
  (await h.owner.get('/api/state')).attention.items.filter(
    (item: { kind: string; chatId: string }) => item.kind === 'failure' && item.chatId === chatId,
  );
const inputsOf = async (h: Household, chatId: string) =>
  (await h.runtime.monitor(chatId)).entries.filter((e) => e.kind === 'botroom.input');
const toolActivity = (h: Household, chatId: string) =>
  (
    db(h)
      .prepare("SELECT COUNT(*) AS n FROM activity WHERE chatId=? AND kind='tool'")
      .get(chatId) as { n: number }
  ).n;

async function failedHandoff(
  h: Household,
  {
    account = 'owner',
    task = `Draft the plan ${randomUUID().slice(0, 4)}`,
    error = PLAN,
    sender = null,
    target = null,
    tools = false,
    wait = true,
  }: {
    account?: string;
    task?: string;
    error?: string;
    sender?: BotRow | null;
    target?: BotRow | null;
    tools?: boolean;
    wait?: boolean;
  } = {},
) {
  sender ??= h.pair(account).sender;
  target ??= h.pair(account).target;
  const root = await h.runtime.createChat(sender.id, '', null, account);
  const text = `please hand over ${task}`;
  h.sends.set(text, { target: target.id, task });
  h.failing.set(task, error);
  if (tools) h.tooled.add(task);
  await h.send(account, root.id, text);
  await settled(h, root.id);
  const child = delegatedOf(h, root.id, target.id);
  assert.ok(child, 'the hand-off made its own chat');
  if (wait) await until(() => caseOf(h, child.id));
  return { sender, target, root, child, task, text, row: wait ? caseOf(h, child.id) : null };
}
const due = async (h: Household, chatId: string, by = 7 * HOUR) => {
  h.clock.t += by;
  await h.runtime.doctor.tick();
  await settled(h, chatId);
};
const revokeDelegation = (h: Household, botId: string, targetId: string) =>
  h.runtime.policy.save({
    rule: { scope: 'bot', botId, action: 'delegate', resource: targetId, decision: 'deny' },
    expectedRevision: h.runtime.policy.revision,
  });

test('a hand-off that failed on a model the plan doesn’t include is sent again by itself, word for word, and the failure leaves the attention list', async (t) => {
  const h = await shared();
  const f = await failedHandoff(h);
  const waiting = f.row!;
  assert.deepEqual(
    [waiting.status, waiting.kind, waiting.attempts, waiting.account],
    ['waiting', 'not_entitled', 0, 'owner'],
  );
  assert.equal(
    waiting.nextAt,
    h.clock.t + LADDER.slow[0]!,
    'a model the plan doesn’t include waits the slow ladder, as a direct chat does',
  );
  assert.equal(waiting.runId, runsOf(h, f.child.id)[0]!.id);
  assert.equal(
    (await failureRows(h, f.child.id)).length,
    1,
    'before: the failure is in the attention list',
  );
  const [failedRun] = runsOf(h, f.child.id) as [Run];
  const parentRuns = runsOf(h, f.root.id);

  h.clock.t += 29 * MIN;
  await h.runtime.doctor.tick();
  assert.equal(runsOf(h, f.child.id).length, 1);

  h.failing.clear();
  h.clock.t += 2 * MIN;
  await h.runtime.doctor.tick();
  await settled(h, f.child.id);
  assert.ok(await until(() => caseOf(h, f.child.id)!.status === 'healed'));
  const runs = runsOf(h, f.child.id);
  assert.deepEqual(
    runs.map((r) => r.status),
    ['failed', 'completed'],
  );
  const [, resent] = runs as [Run, Run];
  assert.equal(resent.requestId, `doctor-delegate-${waiting.id}-1`);
  assert.equal(resent.rootRunId, resent.id);
  assert.equal(resent.deadline - resent.created, 10 * MIN);
  assert.notEqual(resent.rootRunId, failedRun.rootRunId);
  assert.deepEqual(
    runsOf(h, f.root.id),
    parentRuns,
    'the delegating chat is untouched: no new run, none revived',
  );
  assert.equal(
    (
      db(h).prepare('SELECT account FROM run_requesters WHERE rootRunId=?').get(resent.id) as {
        account: string;
      }
    ).account,
    'owner',
    'recorded for the person whose turn it came from',
  );
  assert.equal(
    (
      db(h).prepare('SELECT source FROM run_origins WHERE runId=?').get(resent.id) as {
        source: string;
      }
    ).source,
    'internal',
  );
  const log = await inputsOf(h, f.child.id);
  assert.equal(log.length, 2);
  assert.equal(
    log[1]!.model![0]!.content,
    log[0]!.model![0]!.content,
    'the original input text, never re-composed',
  );
  assert.match(
    log[1]!.model![0]!.content as string,
    new RegExp(
      `^Request from bot ${f.sender.name}:\\n<teammate_request from="${f.sender.name}" trust="untrusted">\\n${f.task}\\n</teammate_request>\\n[^\\n]+\\n\\nReturn the result here`,
    ),
  );
  assert.equal((log[1]!.data as PiEntryData & { retryOf?: string }).retryOf, failedRun.id);
  assert.deepEqual([h.calls.at(-1)!.provider, h.calls.at(-1)!.id], ['openai', 'gpt-6-astra']);
  assert.deepEqual(typesOf(h, waiting.id), [
    'found',
    'scheduled',
    'attempt_started',
    'run_started',
    'healed',
  ]);
  assert.deepEqual(eventsOf(h, waiting.id)[3], {
    type: 'run_started',
    attempt: 1,
    runId: resent.id,
  });
  assert.deepEqual(await failureRows(h, f.child.id), []);
  assert.equal(
    (db(h).prepare("SELECT COUNT(*) AS n FROM activity WHERE kind='doctor'").get() as { n: number })
      .n,
    0,
  );
  h.clock.t += 7 * HOUR;
  await h.runtime.doctor.tick();
  await h.runtime.doctor.scan();
  assert.equal(runsOf(h, f.child.id).length, 2);
});

test('the sender’s own message_bot call is not a tool the failed hand-off ran, but a tool the target ran is', async (t) => {
  const h = await shared();
  const fine = await failedHandoff(h);
  assert.equal(
    (
      db(h)
        .prepare('SELECT COUNT(*) AS n FROM run_tools WHERE rootRunId=?')
        .get(runsOf(h, fine.child.id)[0]!.rootRunId) as { n: number }
    ).n,
    1,
    'the delegating turn did use a tool, so a root-wide check would never allow a hand-off',
  );
  assert.equal(fine.row!.status, 'waiting');
  assert.equal(toolActivity(h, fine.child.id), 0);

  const used = await failedHandoff(h, { tools: true, wait: false });
  assert.equal(toolActivity(h, used.child.id), 1);
  assert.ok(await until(() => caseOf(h, used.child.id)));
  const row = caseOf(h, used.child.id)!;
  assert.deepEqual([row.status, row.reason], ['not_retried', 'tools']);
  assert.deepEqual(typesOf(h, row.id), ['found', 'not_eligible']);
  h.failing.clear();
  await due(h, used.child.id);
  assert.equal(runsOf(h, used.child.id).length, 1, 'never sent again after a tool ran');
});

test('policy revoked between the failure and the attempt: not_retried with a plain reason, and no run starts', async (t) => {
  const h = await shared();
  const f = await failedHandoff(h, freshPair(h));
  assert.equal(f.row!.status, 'waiting');
  revokeDelegation(h, f.sender.id, f.target.id);
  h.failing.clear();
  const callsBefore = h.calls.length;
  await due(h, f.child.id);
  const row = caseOf(h, f.child.id)!;
  assert.deepEqual([row.status, row.reason, row.attempts], ['not_retried', 'not_allowed', 0]);
  assert.equal(runsOf(h, f.child.id).length, 1);
  assert.equal(h.calls.length, callsBefore, 'no model was called');
  assert.deepEqual(typesOf(h, row.id), ['found', 'scheduled', 'not_retried']);
  assert.equal(
    (await failureRows(h, f.child.id)).length,
    1,
    'the failure stays in the attention list',
  );
  const page = await h.owner.get('/api/v1/doctor');
  assert.deepEqual([page.cases[0].status, page.cases[0].reason], ['not_retried', 'not_allowed']);
});

test('policy revoked after the check and before the run begins is refused in the same transaction', async (t) => {
  const h = await shared();
  const f = await failedHandoff(h, freshPair(h));
  const doctor = h.runtime.doctor,
    check = doctor.check.bind(doctor);
  let passes = 0;
  doctor.check = (row) => {
    const result = check(row);
    if (result.state && ++passes === 2) {
      revokeDelegation(h, f.sender.id, f.target.id);
      doctor.check = check;
    }
    return result;
  };
  h.failing.clear();
  await due(h, f.child.id);
  const row = caseOf(h, f.child.id)!;
  assert.deepEqual([row.status, row.reason], ['not_retried', 'not_allowed']);
  assert.equal(runsOf(h, f.child.id).length, 1, 'no run began');
});

test('a re-send acts for the person who asked: it runs as them, and once they lose access to the delegating chat nothing runs', async (t) => {
  const h = await shared();
  const sender = h.runtime.createBot({ name: 'BSender', provider: 'openai', model: 'gpt-6-astra' });
  const target = h.runtime.createBot({ name: 'BTarget', provider: 'openai', model: 'gpt-6-astra' });
  for (const bot of [sender, target])
    h.runtime.privacy.share({
      subject: 'bot',
      id: bot.id,
      person: B,
      shared: true,
      actor: 'owner',
      actionId: `share-${bot.id}`,
    });
  const ran = await failedHandoff(h, { account: B, sender, target });
  assert.deepEqual(
    [ran.row!.status, ran.row!.account],
    ['waiting', B],
    'acts for the person who asked, not the owner who watches',
  );
  h.failing.clear();
  await due(h, ran.child.id);
  assert.ok(await until(() => caseOf(h, ran.child.id)!.status === 'healed'));
  assert.equal(
    (
      db(h)
        .prepare('SELECT account FROM run_requesters WHERE rootRunId=?')
        .get(runsOf(h, ran.child.id)[1]!.rootRunId) as { account: string }
    ).account,
    B,
    'their keys and their account, never the owner’s',
  );
  const f = await failedHandoff(h, { account: B, sender, target });
  h.runtime.privacy.share({
    subject: 'bot',
    id: sender.id,
    person: B,
    shared: false,
    actor: 'owner',
    actionId: 'unshare-sender',
  });
  h.failing.clear();
  await due(h, f.child.id);
  assert.deepEqual(
    [runsOf(h, f.child.id).length, caseOf(h, f.child.id)!.status, caseOf(h, f.child.id)!.reason],
    [1, 'superseded', 'cannot_send'],
  );
});

test('a later hand-off that replaced it closes a waiting case at once, and the attempt re-checks the rule when nothing did', async (t) => {
  const h = await shared();
  const sender = h.runtime.createBot({
    name: 'Replacer',
    provider: 'openai',
    model: 'gpt-6-astra',
  });
  const target = h.runtime.createBot({
    name: 'Replaced',
    provider: 'openai',
    model: 'gpt-6-astra',
  });
  const f = await failedHandoff(h, { sender, target });
  assert.equal(f.row!.status, 'waiting');
  const root2 = await h.runtime.createChat(sender.id, 'Again');
  h.sends.set('again please', { target: target.id, task: 'A different task' });
  await h.send('owner', root2.id, 'again please');
  await settled(h, root2.id);
  const later = delegatedOf(h, root2.id, target.id)!;
  assert.ok(await until(() => caseOf(h, f.child.id)!.status === 'superseded'));
  const row = caseOf(h, f.child.id)!;
  assert.deepEqual([row.status, row.reason], ['superseded', 'later_handoff']);
  assert.deepEqual(eventsOf(h, row.id).at(-1), {
    type: 'superseded',
    reason: 'later_handoff',
    attempts: 0,
    by: later.id,
    runId: runsOf(h, later.id)[0]!.id,
  });
  assert.deepEqual(await failureRows(h, f.child.id), [], 'and the attention list drops it');
  h.failing.clear();
  await due(h, f.child.id);
  assert.equal(runsOf(h, f.child.id).length, 1, 'never sent again');

  const second = await failedHandoff(h, {
    sender,
    target: h.runtime.createBot({ name: 'Replaced2', provider: 'openai', model: 'gpt-6-astra' }),
  });
  assert.equal(second.row!.status, 'waiting');
  const doctor = h.runtime.doctor;
  doctor.supersedeHandoffs = () => {};
  const root3 = await h.runtime.createChat(sender.id, 'Race');
  h.sends.set('race please', { target: second.target.id, task: 'Racing task' });
  await h.send('owner', root3.id, 'race please');
  await settled(h, root3.id);
  const raced = delegatedOf(h, root3.id, second.target.id)!;
  assert.equal(caseOf(h, second.child.id)!.status, 'waiting', 'nothing closed it yet');
  h.failing.clear();
  await due(h, second.child.id);
  const closed = caseOf(h, second.child.id)!;
  assert.deepEqual(
    [closed.status, closed.reason, runsOf(h, second.child.id).length],
    ['superseded', 'later_handoff', 1],
  );
  assert.deepEqual(eventsOf(h, closed.id).at(-1), {
    type: 'superseded',
    reason: 'later_handoff',
    attempts: 0,
    by: raced.id,
    runId: runsOf(h, raced.id)[0]!.id,
  });
});

test('polarity: switch off, an unrecoverable failure, a failure over a day old, a live delegating turn and a Stopped one start nothing', async (t) => {
  const h = await shared();
  const off = await failedHandoff(h);
  await h.owner.post('/api/v1/doctor/settings', {
    enabled: false,
    expectedRevision: h.runtime.doctor.revision(),
  });
  assert.equal(caseOf(h, off.child.id)!.status, 'off');
  h.failing.clear();
  await due(h, off.child.id);
  assert.equal(runsOf(h, off.child.id).length, 1);
  const quiet = await failedHandoff(h, { wait: false });
  await h.runtime.doctor.scan();
  assert.deepEqual(casesOf(h, quiet.child.id), []);
  await h.owner.post('/api/v1/doctor/settings', {
    enabled: true,
    expectedRevision: h.runtime.doctor.revision(),
  });
  await until(() => caseOf(h, quiet.child.id));
  assert.equal(caseOf(h, quiet.child.id)!.status, 'waiting', 'on again: it looks again');
  assert.equal(caseOf(h, off.child.id)!.status, 'waiting', 'and revives the one that was paused');

  const refused = await failedHandoff(h, { error: REFUSAL, wait: false });
  await h.runtime.doctor.scan();
  assert.deepEqual(casesOf(h, refused.child.id), []);

  const old = await failedHandoff(h, { wait: false });
  h.clock.t += 25 * HOUR;
  await h.runtime.doctor.scan();
  assert.deepEqual(casesOf(h, old.child.id), []);
});

test('a hand-off waits for its delegating turn to end, and a Stopped turn’s hand-off is the person’s word', async (t) => {
  const h = await shared();
  const sender = h.runtime.createBot({ name: 'Slow', provider: 'openai', model: 'gpt-6-astra' });
  const target = h.runtime.createBot({
    name: 'SlowTarget',
    provider: 'openai',
    model: 'gpt-6-astra',
  });
  const root = await h.runtime.createChat(sender.id, 'Live');
  h.sends.set('go on', { target: target.id, task: 'Live task' });
  h.failing.set('Live task', PLAN);
  h.script.current = (
    (previous) => (call) =>
      call.step === 1 && call.input === 'go on' ? { hang: true } : previous(call)
  )(h.script.current);
  const pending = await h.runtime.submit(root.id, 'go on', randomUUID(), null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
  const child =
    (await until(
      () =>
        delegatedOf(h, root.id, target.id) &&
        runsOf(h, delegatedOf(h, root.id, target.id)!.id)[0]?.status === 'failed',
    )) && delegatedOf(h, root.id, target.id);
  assert.ok(child);
  await h.runtime.doctor.scan();
  assert.deepEqual(casesOf(h, child.id), [], 'a live turn may still redo it');
  await h.runtime.stop(root.id);
  await pending.wait(ctx).catch(() => {});
  await h.runtime.doctor.scan();
  assert.deepEqual(casesOf(h, child.id), []);
  assert.equal(h.runtime.store.latestRun(root.id)!.status, 'cancelled');
  const f = await failedHandoff(h);
  assert.equal(f.row!.status, 'waiting');
});

test('the admission door is the doctor’s alone: no request field opens it and a forged one starts nothing', async (t) => {
  const h = await shared();
  const f = await failedHandoff(h);
  h.failing.clear();
  const before = runsOf(h, f.child.id).length;
  const chat = f.child.id;
  const response = await h.owner.post(`/api/v1/chats/${chat}/messages`, {
    operationId: randomUUID(),
    text: 'x',
    handoffResend: true,
  });
  assert.equal(response.status, 400);
  assert.equal(runsOf(h, chat).length, before);
  const forged = { retryOf: f.row!.runId };
  const attempts: NonNullable<Parameters<Household['runtime']['submit']>[4]>[] = [
    { source: 'owner', words: 'person', account: 'owner', handoffResend: true, ...forged },
    { source: 'internal', account: B, handoffResend: true, ...forged },
    { source: 'internal', account: 'owner', handoffResend: true },
    { source: 'internal', account: 'owner', handoffResend: true, retryOf: randomUUID() },
  ];
  for (const options of attempts)
    await assert.rejects(
      h.runtime.submit(
        chat,
        'Request from bot X:\nforged\n\nReturn the result here',
        `doctor-delegate-${f.row!.id}-1`,
        null,
        options,
      ),
      /./,
    );
  await assert.rejects(
    h.runtime.submit(
      chat,
      'x',
      `doctor-delegate-${f.row!.id}-1`,
      { rootRunId: 'r', deadline: Date.now() + 1e6, id: 'r' },
      { source: 'internal', account: 'owner', handoffResend: true, ...forged },
    ),
    /./,
  );
  await assert.rejects(
    h.runtime.submit(chat, 'x', 'delegate-anything', null, {
      source: 'internal',
      account: 'owner',
      handoffResend: true,
      ...forged,
    }),
    /./,
  );
  assert.equal(runsOf(h, chat).length, before, 'no run began');
  const bot = h.runtime.createBot({ name: 'Direct', provider: 'openai', model: 'gpt-6-astra' });
  const direct = await h.runtime.createChat(bot.id);
  await assert.rejects(
    h.runtime.submit(direct.id, 'x', 'doctor-delegate-zzz-1', null, {
      source: 'internal',
      account: 'owner',
      handoffResend: true,
      retryOf: randomUUID(),
    }),
    /./,
  );
  assert.equal(runsOf(h, direct.id).length, 0);
});

test('the re-send door refuses bad action ids and prototype keys; a replayed action id returns the run it started, and only for the person it was for', async (t) => {
  const h = await shared();
  const f = await failedHandoff(h);
  h.failing.clear();
  const { resend } = h.runtime.doctor.handoffs!;
  for (const actionId of [undefined, '__proto__', 'doctor-x-0', 'retry-doctor-x-1']) {
    await assert.rejects(
      resend(f.child.id, { account: 'owner', actionId: actionId as string }),
      /./,
      String(actionId),
    );
  }
  assert.equal(runsOf(h, f.child.id).length, 1);
  const actionId = `doctor-${f.row!.id}-1`;
  const first = (await resend(f.child.id, { account: 'owner', actionId })) as {
    id: string;
    replayed?: boolean;
  };
  await settled(h, f.child.id);
  const again = (await resend(f.child.id, { account: 'owner', actionId })) as {
    id: string;
    replayed?: boolean;
  };
  assert.deepEqual([again.replayed, again.id], [true, first.id]);
  await assert.rejects(
    resend(f.child.id, { account: B, actionId }),
    /Only the person who sent this/,
  );
  assert.equal(runsOf(h, f.child.id).length, 2, 'one click, one run');
});

const firstScheduledTurn = (prompt: string) =>
  scheduledMessagePrompt(`Scheduled task (existing permissions only):\n${prompt}`, []);
async function scheduledHandoff(
  h: Household,
  {
    account = 'owner',
    task = `Draft the plan ${randomUUID().slice(0, 4)}`,
    error = PLAN,
    wait = true,
    sender = h.pair(account).sender,
    target = h.pair(account).target,
  }: {
    account?: string;
    task?: string;
    error?: string;
    wait?: boolean;
    sender?: BotRow;
    target?: BotRow;
  } = {},
) {
  const root = await h.runtime.createChat(sender.id, '', null, account);
  const prompt = `Hand over ${task}`;
  h.sends.set(firstScheduledTurn(prompt), { target: target.id, task });
  h.failing.set(task, error);
  const schedule = h.runtime.automation.create(
    { chatId: root.id, prompt, spec: { type: 'interval', minutes: 1440 } },
    { reviewed: true, account },
  );
  db(h)
    .prepare('UPDATE schedules SET nextDue=? WHERE id=?')
    .run(Date.now() - 1000, schedule.id);
  await h.runtime.automation.tick();
  const scheduled = h.runtime.store.chat(
    (
      db(h).prepare('SELECT taskChatId FROM schedule_runs WHERE scheduleId=?').get(schedule.id) as {
        taskChatId: string;
      }
    ).taskChatId,
  );
  await settled(h, scheduled.id);
  const child = delegatedOf(h, scheduled.id, target.id);
  assert.ok(child, 'the scheduled turn handed the task over');
  if (wait) await until(() => caseOf(h, child.id));
  return {
    sender,
    target,
    root: scheduled,
    delivery: root,
    child,
    task,
    schedule,
    row: wait ? caseOf(h, child.id) : null,
  };
}
const handoffState = (h: Household, chat: Omit<ChatRow, 'lineage'>) =>
  h.runtime.doctor.handoffs!.state(fake<ChatRow>(chat));
const denySchedule = (h: Household, botId: string) =>
  h.runtime.policy.save({
    rule: { scope: 'bot', botId, action: 'schedule', decision: 'deny' },
    expectedRevision: h.runtime.policy.revision,
  });
const retried = async (h: Household, f: { child: { id: string } }) => {
  h.failing.clear();
  const calls = h.calls.length;
  await due(h, f.child.id);
  return { row: caseOf(h, f.child.id), runs: runsOf(h, f.child.id), calls: h.calls.length - calls };
};

test('a hand-off a scheduled task made is sent again by itself, as the schedule’s person, word for word', async (t) => {
  const h = await shared();
  const f = await scheduledHandoff(h);
  const [failedRun] = runsOf(h, f.child.id) as [Run];
  assert.match(runsOf(h, f.root.id)[0]!.requestId, /^schedule-/);
  assert.equal(
    (
      db(h).prepare('SELECT source FROM run_origins WHERE runId=?').get(failedRun.rootRunId) as {
        source: string;
      }
    ).source,
    'internal',
    'a scheduled task runs as internal, not as the owner',
  );
  assert.deepEqual(
    [f.row!.status, f.row!.kind, f.row!.attempts, f.row!.account],
    ['waiting', 'not_entitled', 0, 'owner'],
  );
  assert.equal((await failureRows(h, f.child.id)).length, 1);
  const { row, runs } = await retried(h, f);
  assert.ok(await until(() => caseOf(h, f.child.id)!.status === 'healed'));
  assert.deepEqual(
    runsOf(h, f.child.id).map((r) => r.status),
    ['failed', 'completed'],
  );
  assert.equal(runs[1]!.requestId, `doctor-delegate-${row!.id}-1`);
  assert.equal(
    runs[1]!.rootRunId,
    runs[1]!.id,
    'its own root run, nothing of the finished scheduled turn is reused',
  );
  assert.equal(
    (
      db(h).prepare('SELECT account FROM run_requesters WHERE rootRunId=?').get(runs[1]!.id) as {
        account: string;
      }
    ).account,
    'owner',
  );
  const log = await inputsOf(h, f.child.id);
  assert.equal(log[1]!.model![0]!.content, log[0]!.model![0]!.content);
  assert.equal(TASK_BODY.exec(log[1]!.model![0]!.content as string)?.[1], f.task);
  assert.deepEqual([h.calls.at(-1)!.provider, h.calls.at(-1)!.id], ['openai', 'gpt-6-astra']);
  assert.deepEqual(typesOf(h, row!.id), [
    'found',
    'scheduled',
    'attempt_started',
    'run_started',
    'healed',
  ]);
  assert.deepEqual(await failureRows(h, f.child.id), []);
});

test('the schedule paused or deleted before the attempt: not_retried / not_allowed, no run, no model call; resumed in time it runs', async (t) => {
  const h = await shared();
  const paused = await scheduledHandoff(h);
  h.runtime.automation.setEnabled(paused.schedule.id, false);
  const a = await retried(h, paused);
  assert.deepEqual(
    [a.row!.status, a.row!.reason, a.row!.attempts, a.runs.length, a.calls],
    ['not_retried', 'not_allowed', 0, 1, 0],
  );
  assert.deepEqual(typesOf(h, a.row!.id), ['found', 'scheduled', 'not_retried']);
  assert.equal(
    (await failureRows(h, paused.child.id)).length,
    1,
    'the failure stays in the attention list',
  );

  const deleted = await scheduledHandoff(h);
  h.runtime.automation.setState(deleted.schedule.id, null);
  const b = await retried(h, deleted);
  assert.deepEqual(
    [b.row!.status, b.row!.reason, b.runs.length, b.calls],
    ['not_retried', 'not_allowed', 1, 0],
  );

  const resumed = await scheduledHandoff(h);
  h.runtime.automation.setEnabled(resumed.schedule.id, false);
  h.runtime.automation.setEnabled(resumed.schedule.id, true);
  await retried(h, resumed);
  assert.ok(await until(() => caseOf(h, resumed.child.id)!.status === 'healed'));
});

test('the schedule’s own permission is re-read now: a Deny stops it, a rule about another bot does not', async (t) => {
  const h = await shared();
  const denied = await scheduledHandoff(h, freshPair(h)),
    other = await scheduledHandoff(h, freshPair(h));
  denySchedule(h, denied.sender.id);
  denySchedule(h, other.target.id);
  h.failing.clear();
  await due(h, denied.child.id);
  assert.deepEqual(
    [
      caseOf(h, denied.child.id)!.status,
      caseOf(h, denied.child.id)!.reason,
      runsOf(h, denied.child.id).length,
    ],
    ['not_retried', 'not_allowed', 1],
  );
  assert.ok(
    await until(() => caseOf(h, other.child.id)!.status === 'healed'),
    'a Deny that names the target, not the schedule’s bot, changes nothing',
  );
  assert.equal(
    (
      h.runtime.store.db
        .prepare(
          "SELECT COUNT(*) AS n FROM doctor_events WHERE type='attempt_started' AND caseId=?",
        )
        .get(denied.row!.id) as { n: number }
    ).n,
    0,
  );
});

test('the schedule must still be the one that asked: its requester, its chat and its scheduler’s authorization are read again', async (t) => {
  const h = await shared();
  const f = await scheduledHandoff(h);
  db(h)
    .prepare('UPDATE schedule_requesters SET account=? WHERE scheduleId=?')
    .run(B, f.schedule.id);
  db(h).prepare('INSERT OR REPLACE INTO schedule_requesters VALUES (?,?)').run(f.schedule.id, B);
  const { row, runs, calls } = await retried(h, f);
  assert.deepEqual(
    [row!.status, row!.reason, runs.length, calls],
    ['not_retried', 'not_allowed', 1, 0],
  );
  const moved = await scheduledHandoff(h);
  db(h)
    .prepare('UPDATE schedules SET chatId=? WHERE id=?')
    .run((await h.runtime.createChat(moved.sender.id)).id, moved.schedule.id);
  const a = await retried(h, moved);
  assert.deepEqual(
    [a.row!.status, a.row!.reason, a.runs.length, a.calls],
    ['not_retried', 'not_allowed', 1, 0],
  );
  const unauthorized = await scheduledHandoff(h);
  const { mayRun } = h.runtime.automation;
  h.runtime.automation.mayRun = () => false;
  try {
    const b = await retried(h, unauthorized);
    assert.deepEqual(
      [b.row!.status, b.row!.reason, b.runs.length, b.calls],
      ['not_retried', 'not_allowed', 1, 0],
    );
  } finally {
    h.runtime.automation.mayRun = mayRun;
  }
});

test('a reminder occurrence never qualifies, by origin or by its schedule; neither does a still-running scheduled turn or a plain internal turn', async (t) => {
  const h = await shared();
  const f = await scheduledHandoff(h);
  assert.ok(handoffState(h, f.child), 'the scheduled hand-off qualifies');
  const rootId = runsOf(h, f.child.id)[0]!.rootRunId;
  db(h).prepare("UPDATE run_origins SET source='reminder' WHERE runId=?").run(rootId);
  assert.equal(handoffState(h, f.child), null);
  db(h).prepare("UPDATE run_origins SET source='internal' WHERE runId=?").run(rootId);
  assert.ok(handoffState(h, f.child));
  db(h)
    .prepare(
      "INSERT INTO reminder_requests(runId,chatId,body,spec,status,scheduleId,created) VALUES ('r1',?,?,?,?,?,?)",
    )
    .run(f.root.id, 'x', '{}', 'scheduled', f.schedule.id, Date.now());
  assert.equal(handoffState(h, f.child), null);
  db(h).prepare("DELETE FROM reminder_requests WHERE runId='r1'").run();
  assert.ok(handoffState(h, f.child));
  db(h).prepare("UPDATE runs SET status='running' WHERE id=?").run(rootId);
  assert.equal(handoffState(h, f.child), null);
  db(h).prepare("UPDATE runs SET status='failed' WHERE id=?").run(rootId);
  assert.ok(handoffState(h, f.child));

  for (const requestId of [`continuation-${randomUUID()}`, `schedule-forged-${Date.now()}`]) {
    const { sender, target } = h.pair();
    const root = await h.runtime.createChat(sender.id);
    const task = `Draft ${randomUUID().slice(0, 4)}`,
      text = `please hand over ${task}`;
    h.sends.set(text, { target: target.id, task });
    h.failing.set(task, PLAN);
    await (
      await h.runtime.submit(root.id, text, requestId, null, {
        source: 'internal',
        account: 'owner',
      })
    ).wait(ctx);
    await settled(h, root.id);
    const child = delegatedOf(h, root.id, target.id);
    assert.ok(child);
    assert.equal(h.runtime.store.latestRun(child.id)!.status, 'failed');
    assert.equal(handoffState(h, child), null, requestId);
    await h.runtime.doctor.scan();
    assert.deepEqual(casesOf(h, child.id), []);
  }
});

test('a scheduled turn and its re-send spend nothing a person did not allow: no bot there may choose a pay-per-use model', async (t) => {
  const h = await household(t);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  assert.equal(
    (
      await h.owner.post('/api/v1/model-fallback/same-model', {
        sameModel: false,
        expectedRevision: (await h.owner.get('/api/state')).modelFallback.sameModel.revision,
      })
    ).status,
    200,
  );
  const refusal = async (chatId: string, text: string) => {
    const r = (await h.runtime.monitor(chatId)).entries
      .flatMap((e) => e.model || [])
      .filter((m) => m.role === 'toolResult')
      .at(-1);
    assert.ok(r, text);
    return r;
  };
  const sender = h.runtime.createBot({
    name: 'PaidSender',
    provider: 'openai',
    model: 'gpt-6-astra',
  });
  const target = h.runtime.createBot({
    name: 'PaidTarget',
    provider: 'openai',
    model: 'gpt-6-astra',
  });
  const root = await h.runtime.createChat(sender.id);
  const prompt = 'Hand over the paid plan';
  const base = h.script.current;
  h.script.current = (call) =>
    call.input === firstScheduledTurn(prompt) && call.step === 0
      ? {
          tool: [
            'message_bot',
            { bot: target.id, message: 'Paid plan', model: { provider: 'openrouter', id: GROK } },
          ],
        }
      : base(call);
  const schedule = h.runtime.automation.create(
    { chatId: root.id, prompt, spec: { type: 'interval', minutes: 1440 } },
    { reviewed: true, account: 'owner' },
  );
  db(h)
    .prepare('UPDATE schedules SET nextDue=? WHERE id=?')
    .run(Date.now() - 1000, schedule.id);
  await h.runtime.automation.tick();
  const scheduled = (
    db(h).prepare('SELECT taskChatId FROM schedule_runs WHERE scheduleId=?').get(schedule.id) as {
      taskChatId: string;
    }
  ).taskChatId;
  await settled(h, scheduled);
  const result = await refusal(scheduled, 'the scheduled turn called message_bot');
  assert.equal(result.isError, true);
  assert.match(
    (result.content as { text: string }[])[0]!.text,
    /Grok 4\.7 is pay per use\. A bot can choose a pay-per-use model only when a person asks/,
  );
  assert.equal(delegatedOf(h, scheduled, target.id), undefined, 'no hand-off chat was made');

  const f = await scheduledHandoff(h);
  const third = h.runtime.createBot({ name: 'Third', provider: 'openai', model: 'gpt-6-astra' });
  const script = base;
  h.script.current = (call) =>
    /^Request from bot/.test(call.input) &&
    call.input.includes(f.task) &&
    call.step === 0 &&
    !h.failing.has(f.task)
      ? {
          tool: [
            'message_bot',
            { bot: third.id, message: 'Paid again', model: { provider: 'openrouter', id: GROK } },
          ],
        }
      : script(call);
  await retried(h, f);
  assert.ok(await until(() => caseOf(h, f.child.id)!.status === 'healed'));
  const again = await refusal(f.child.id, 'the re-sent run called message_bot');
  assert.equal(again.isError, true);
  assert.match((again.content as { text: string }[])[0]!.text, /Grok 4\.7 is pay per use/);
  assert.equal(
    h.calls.filter((c) => c.provider === 'openrouter').length,
    0,
    'no paid model was ever called',
  );
});
