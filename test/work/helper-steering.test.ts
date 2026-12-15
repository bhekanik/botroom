import test from 'node:test';
import assert from 'node:assert/strict';
import {
  asksHelper,
  deferred,
  fixture,
  helperChats,
  helperRow,
  isContinuation,
  until,
  wakes,
} from '../support/helper-background-fixture.ts';
import type { ModelCall, Step } from '../support/helper-background-fixture.ts';

const T = { timeout: 60_000 };
const STEER = 'Also compare form D';
const REPORT = {
  status: 'completed',
  summary: 'Form C1 and form D both apply.',
  findings: [{ text: 'Form D is listed.', citation: 'https://example.com/levy' }],
  limitations: [],
};

function steersAfterAsking(steer: (call: ModelCall) => Step) {
  const start = asksHelper('Read the council portal');
  return (call: ModelCall): Step | undefined => {
    if (isContinuation(call)) return call.step === 0 ? { text: 'Noted.' } : undefined;
    return call.input.includes(STEER) ? steer(call) : start(call);
  };
}

test(
  'a steer reaches a running helper at its next step, inside the authority it was started with',
  T,
  async (t) => {
    const f = await fixture(t);
    const gate = deferred();
    f.script.helper = (call) =>
      call.step === 0
        ? { wait: gate.promise, then: { tool: ['calculate', { expression: '2+2' }] } }
        : call.step === 1
          ? { tool: ['rename_self', { name: 'Steered' }] }
          : call.step === 2
            ? { tool: ['helper_report', REPORT] }
            : { text: 'Reported.' };
    f.script.parent = steersAfterAsking((call) =>
      call.step === 0 ? { tool: ['helper_steer', { message: STEER }] } : { text: 'Passed it on.' },
    );
    await f.send('Read the council portal in the background');
    assert.ok(
      await until(() => helperChats(f.runtime).length === 1 && f.log.some((c) => c.helper)),
    );
    const [helper] = helperChats(f.runtime) as [string];
    const before = helperRow(f.runtime, helper)!;
    await f.send(`${STEER} as well`);
    const steered = f.runtime.store.db
      .prepare('SELECT * FROM steering_receipts WHERE chatId=?')
      .all(helper);
    assert.equal(steered.length, 1, 'the steer is a receipt on the helper’s own run');
    gate.resolve();
    assert.ok(await until(() => wakes(f.runtime, f.desk.id).some((r) => r.status === 'completed')));
    const read = f.log.find((c) => c.helper && c.step === 1)!;
    assert.match(read.input, /Also compare form D/, 'the helper reads the steer at its next step');
    assert.match(read.input, /not new authority/);
    const refused = f.log.find((c) => c.helper && c.step === 2)!;
    assert.equal(refused.results.at(-1)!.tool, 'rename_self');
    assert.match(
      refused.results.at(-1)!.text,
      /stays with your main bot/,
      'a steer widened nothing',
    );
    const after = helperRow(f.runtime, helper)!;
    assert.equal(after.authorityJson, before.authorityJson, 'the stored authority is unchanged');
    assert.equal(after.status, 'completed');
    assert.match(after.resultJson!, /form D/);
  },
);

test(
  'default steering skips a held helper and direct steering refuses it without a new run',
  T,
  async (t) => {
    const f = await fixture(t);
    const gate = deferred();
    f.script.helper = (call) =>
      call.step === 0
        ? { wait: gate.promise, then: { tool: ['helper_report', REPORT] } }
        : { text: 'Reported.' };
    f.script.parent = asksHelper('First read');
    await f.send('Start first');
    assert.ok(await until(() => helperChats(f.runtime).length === 1));
    const heldChat = helperChats(f.runtime)[0];
    assert.ok(heldChat);
    const held = helperRow(f.runtime, heldChat)!;
    f.runtime.store.db.prepare("UPDATE helper_runs SET mode='work_held' WHERE id=?").run(held.id);
    f.script.parent = asksHelper('Second read');
    await f.send('Start second');
    assert.ok(await until(() => helperChats(f.runtime).length === 2));
    const liveChat = helperChats(f.runtime).find((id) => id !== heldChat)!;
    f.script.parent = steersAfterAsking((call) =>
      call.step === 0 ? { tool: ['helper_steer', { message: STEER }] } : { text: 'Passed.' },
    );
    await f.send(STEER);
    assert.equal(
      f.runtime.store.db
        .prepare('SELECT COUNT(*) AS n FROM steering_receipts WHERE chatId=?')
        .get(liveChat)!.n,
      1,
    );
    const before = f.runtime.store.db
      .prepare('SELECT COUNT(*) AS n FROM runs WHERE chatId=?')
      .get(heldChat)!.n;
    f.script.parent = (call) =>
      call.step === 0
        ? { tool: ['helper_steer', { helperRunId: held.id, message: STEER }] }
        : { text: 'Refused.' };
    await f.send(STEER);
    const refusal = f.log.findLast(
      (call) => !call.helper && call.input.includes(STEER) && call.step === 1,
    )!;
    assert.match(refusal.results[0]!.text, /No helper of yours is working/);
    assert.equal(
      f.runtime.store.db
        .prepare('SELECT COUNT(*) AS n FROM steering_receipts WHERE chatId=?')
        .get(heldChat)!.n,
      0,
    );
    assert.equal(
      f.runtime.store.db.prepare('SELECT COUNT(*) AS n FROM runs WHERE chatId=?').get(heldChat)!.n,
      before,
    );
    gate.resolve();
  },
);
