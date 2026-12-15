import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deferred,
  fixture,
  runsOf,
  toolResults,
  until,
} from '../support/helper-background-fixture.ts';
import type { ModelCall, Step } from '../support/helper-background-fixture.ts';
import type { DelegatedTask } from '../../server/work/delegated-runs.ts';

const T = { timeout: 60_000 };
const TASK = 'Plan the week for the household';
const STEER = 'Also include the school run';
const tasks = (f: Awaited<ReturnType<typeof fixture>>) =>
  f.runtime.store.db
    .prepare("SELECT * FROM delegated_runs WHERE mode='background' ORDER BY rowid")
    .all() as DelegatedTask[];
const teammateSees = (call: ModelCall) => /Request from a teammate|passes it on/.test(call.input);

function lead(call: ModelCall): Step {
  if (/Botroom teammate result/.test(call.input)) return { text: 'PA returned the plan.' };
  if (call.input.includes(STEER))
    return call.step === 0
      ? { tool: ['message_bot', { bot: 'PA', message: STEER }] }
      : { text: 'Passed it on.' };
  return call.step === 0
    ? { tool: ['message_bot', { bot: 'PA', message: TASK, mode: 'background' }] }
    : { text: 'PA is working on it.' };
}

test(
  'a change for a busy teammate reaches its running task as steering, in its chat, with the authority it started with',
  T,
  async (t) => {
    const f = await fixture(t);
    const gate = deferred();
    t.after(() => gate.resolve());
    const pa = f.runtime.createBot({ name: 'PA', instructions: 'Test teammate.' }, 'owner');
    const workRule = (decision: 'deny' | 'allow') =>
      f.runtime.policy.save({
        id: f.runtime.policy.rules().find((row) => row.rule.action === 'memory')?.id,
        rule: { scope: 'bot', botId: pa.id, action: 'memory', decision },
        expectedRevision: f.runtime.policy.revision,
      });
    workRule('deny');
    const passedOn: Step[] = [
      { tool: ['work_open', { title: 'School run', doneWhen: 'It is planned' }] },
      { tool: ['calculate', { expression: '6*7' }] },
      { text: 'Planned with the school run.' },
    ];
    f.script.parent = (call) =>
      !teammateSees(call)
        ? lead(call)
        : /passes it on/.test(call.input)
          ? passedOn[call.step]
          : call.step === 0
            ? { wait: gate.promise, then: { tool: ['calculate', { expression: '2+2' }] } }
            : undefined;
    await f.send('Ask PA to plan the week');
    assert.ok(
      await until(
        () => !!tasks(f)[0]?.childChatId && !!f.runtime.store.run(tasks(f)[0]!.childChatId!),
      ),
    );
    const before = tasks(f)[0]!;
    const child = before.childChatId!;
    workRule('allow');
    const childLabels = () => f.runtime.store.requestLabels(before.rootRunId);
    assert.notEqual(childLabels()?.integrity, 'untrusted');
    const submit = f.runtime.store.beginRun.bind(f.runtime.store);
    f.runtime.store.beginRun = (...args) => {
      const run = submit(...args);
      if (run && args[0] === f.desk.id && !args[2])
        f.runtime.store.markLabels(run.rootRunId, {
          integrity: 'untrusted',
          confidentiality: 'private',
        });
      return run;
    };
    await f.send(`${STEER}, please`);
    assert.equal(childLabels()?.integrity, 'untrusted', 'the steer carries its request’s labels');
    assert.ok(await until(() => tasks(f).length === 1));
    const steered = f.runtime.store.db
      .prepare('SELECT * FROM steering_receipts WHERE chatId=?')
      .all(child);
    assert.equal(steered.length, 1, 'the steer is a receipt on the teammate’s own run');
    assert.equal(
      f.runtime.store.chats().filter((chat) => chat.parentId === f.desk.id).length,
      1,
      'no second chat was opened',
    );
    assert.match((await toolResults(f.runtime, f.desk.id, 'message_bot')).join('\n'), /passed_on/);
    gate.resolve();
    assert.ok(
      await until(() =>
        f.runtime.store.db
          .prepare("SELECT 1 FROM delivery_receipts WHERE source='delegate' AND sourceId=?")
          .get(before.requestId),
      ),
    );
    const read = f.log.find((c) => /passes it on/.test(c.input));
    assert.ok(read, 'the teammate read the change at its next step');
    assert.match(read.input, new RegExp(STEER));
    assert.match(read.input, /not new authority/);
    assert.equal(
      tasks(f)[0]!.authorityJson,
      before.authorityJson,
      'the stored authority is unchanged',
    );
    assert.equal(tasks(f)[0]!.status, 'completed');
    const refused = await toolResults(f.runtime, child, 'work_open');
    assert.equal(refused.length, 1);
    assert.equal(
      f.runtime.store.db.prepare('SELECT COUNT(*) AS n FROM work_items').get()!.n,
      0,
      'a change permitted only after the task started stays outside its authority',
    );
    assert.match(
      (await toolResults(f.runtime, child, 'calculate')).join('\n'),
      /42/,
      'what it was given still works',
    );
    assert.equal(
      runsOf(f.runtime, f.desk.id).filter((run) => run.requestId === `delegate-result-${before.id}`)
        .length,
      1,
      'the result arrives once',
    );
  },
);

test(
  'Stop on the desk reaches a teammate that is still running and starts no result turn',
  T,
  async (t) => {
    const f = await fixture(t);
    f.runtime.createBot({ name: 'PA', instructions: 'Test teammate.' }, 'owner');
    f.script.parent = (call) => (teammateSees(call) ? { hang: true } : lead(call));
    await f.send('Ask PA to plan the week');
    assert.ok(
      await until(
        () => !!tasks(f)[0]?.childChatId && !!f.runtime.store.run(tasks(f)[0]!.childChatId!),
      ),
    );
    const child = tasks(f)[0]!.childChatId!;
    await f.runtime.stop(f.desk.id);
    assert.ok(await until(() => !f.runtime.store.run(child)), 'Stop reached the running teammate');
    assert.ok(await until(() => tasks(f)[0]!.status === 'cancelled'));
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(
      runsOf(f.runtime, f.desk.id).filter((run) => run.requestId.startsWith('delegate-result-'))
        .length,
      0,
    );
  },
);
