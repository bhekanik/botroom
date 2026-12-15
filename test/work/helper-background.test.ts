import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  asksHelper,
  crashWithHangingHelper,
  deferred,
  fixture,
  hangs,
  isContinuation,
  helperChats,
  helperRow,
  open,
  reports,
  runsOf,
  SCRIPTED_MODELS,
  shortenNextRoot,
  sleep,
  toolResults,
  until,
  wakes,
} from '../support/helper-background-fixture.ts';
import type { Fixture, ModelCall, Script } from '../support/helper-background-fixture.ts';

const T = { timeout: 60_000 };
const isHelper = (f: Fixture) => (id: string) => f.runtime.store.thread(id)?.kind === 'helper';

test(
  'helper_run returns once the helper is admitted, and the report wakes exactly one desk turn that reads it',
  T,
  async (t) => {
    for (const restart of [false, true])
      await t.test(restart ? 'completed-Pi restart' : 'normal settlement', async (t) => {
        const f = await fixture(t);
        const gate = deferred();
        f.script.helper = reports(gate.promise);
        const start = asksHelper('Read the council portal');
        f.script.parent = (call) =>
          /Botroom helper result/.test(call.input)
            ? call.step === 0
              ? {
                  tool: [
                    'run_outcome',
                    {
                      outcome: 'done',
                      reason: 'The helper checked the choices.',
                      evidence: 'The report identifies form C1.',
                      pick: 'Form C1',
                    },
                  ],
                }
              : { text: 'Choose form C1.' }
            : start(call);
        const asked = await f.send(
          'Compare the forms and choose the best option using the council portal in the background',
        );
        assert.equal(
          (asked as { status: string }).status,
          'done',
          'the asking turn ends while the helper still reads',
        );
        const [helper] = helperChats(f.runtime) as [string];
        assert.ok(
          f.runtime.store.run(helper),
          'the helper run is still running after its asker settled',
        );
        const [started] = await toolResults(f.runtime, f.desk.id, 'helper_run');
        assert.match(started!, /"status": ?"started"/);
        assert.equal(helperRow(f.runtime, helper)!.mode, 'background');
        assert.equal(wakes(f.runtime, f.desk.id).length, 0);
        const root = runsOf(f.runtime, f.desk.id)[0]!;
        if (restart) {
          f.runtime.store.db.prepare("UPDATE runs SET status='running' WHERE id=?").run(root.id);
          f.runtime.store.db
            .prepare("UPDATE run_follow_through SET status='observing' WHERE sourceRunId=?")
            .run(root.id);
          await f.restart();
        }
        await sleep(1200);
        assert.equal(
          runsOf(f.runtime, f.desk.id).length,
          1,
          'a running helper owns the wait, not missing-outcome repair',
        );
        gate.resolve();
        assert.ok(
          await until(() => wakes(f.runtime, f.desk.id).some((run) => run.status === 'completed')),
          'the report woke a desk turn',
        );
        await sleep(300);
        const [wake] = wakes(f.runtime, f.desk.id);
        assert.equal(wakes(f.runtime, f.desk.id).length, 1, 'one report starts one turn');
        assert.equal(helperRow(f.runtime, helper)!.status, 'completed');
        const woke = f.log.filter(
          (call) => !call.helper && /Botroom helper result/.test(call.input),
        );
        assert.ok(
          woke.length >= 1 && woke.every((call) => /form C1/.test(call.input)),
          'the woken turn reads the report',
        );
        assert.equal(
          wake!.rootRunId,
          runsOf(f.runtime, f.desk.id)[0]!.rootRunId,
          'the woken turn continues the request that asked',
        );
        const entry = f.runtime.store.db
          .prepare(
            "SELECT payloadJson FROM journal_entries WHERE chatId=? AND kind='helper_result'",
          )
          .get(f.desk.id) as { payloadJson: string };
        assert.match(entry.payloadJson, /form C1/, 'the desk keeps the helper_result entry');
        assert.equal(
          runsOf(f.runtime, f.desk.id).length,
          2,
          'the helper result needs no extra repair turn',
        );
        assert.equal(f.runtime.workItems.outcomeFor(wake!.id)?.outcome, 'done');
      });
  },
);

test(
  'an inline helper whose asker’s slice ends keeps reading, and its report reaches the request',
  T,
  async (t) => {
    const f = await fixture(t);
    const gate = deferred();
    f.script.helper = reports(gate.promise);
    f.script.parent = asksHelper('Inline read', { mode: 'inline' });
    shortenNextRoot(f.runtime, (id) => id === f.desk.id, 1500);
    void f.send('read it inline');
    assert.ok(await until(() => helperChats(f.runtime).length === 1));
    const [helper] = helperChats(f.runtime) as [string];
    assert.equal(helperRow(f.runtime, helper)!.mode, 'inline');
    assert.ok(
      await until(
        () =>
          !f.runtime.store.run(f.desk.id) && helperRow(f.runtime, helper)?.mode === 'background',
        8000,
      ),
      'the asker’s slice ended and the helper now owns the pending result',
    );
    const [root] = runsOf(f.runtime, f.desk.id);
    assert.equal(runsOf(f.runtime, f.desk.id).length, 1, 'no second resumer repeats the read');
    assert.ok(f.runtime.store.run(helper), 'the asker’s abort did not stop the helper');
    assert.equal(helperRow(f.runtime, helper)!.status, 'running', 'nor settle its row');
    assert.equal(helperRow(f.runtime, helper)!.parentRunId, root!.id);
    assert.equal(helperRow(f.runtime, helper)!.rootRunId, root!.rootRunId);
    gate.resolve();
    assert.ok(
      await until(() => wakes(f.runtime, f.desk.id).some((run) => run.status === 'completed')),
    );
    assert.equal(helperRow(f.runtime, helper)!.status, 'completed');
    assert.equal(wakes(f.runtime, f.desk.id).length, 1);
    assert.equal(wakes(f.runtime, f.desk.id)[0]!.rootRunId, root!.rootRunId);
    const resultCalls = f.log.filter(
      (call) => !call.helper && /Botroom helper result/.test(call.input),
    );
    assert.equal(resultCalls.length, 1);
    assert.match(resultCalls[0]!.input, /form C1/);
    const callsBefore = f.log.length;
    await f.restart();
    await sleep(300);
    assert.equal(f.log.length, callsBefore, 'restart repeats neither the read nor its result');
    assert.equal(runsOf(f.runtime, f.desk.id).length, 2);
    assert.equal(runsOf(f.runtime, helper).length, 1);
  },
);

test(
  'a helper that reaches its slice deadline carries on in a new slice, on its own model, and the desk is told once',
  T,
  async (t) => {
    const f = await fixture(t, null, [
      ...SCRIPTED_MODELS,
      { provider: 'openai', id: 'gpt-4.1-mini', name: 'Scripted mini' },
    ]);
    f.script.helper = (call) => (isContinuation(call) ? reports()(call) : hangs());
    f.script.parent = asksHelper('Slow read', {
      model: { provider: 'openai', id: 'gpt-4.1-mini' },
    });
    shortenNextRoot(f.runtime, isHelper(f), 1200);
    await f.send('read it');
    const [helper] = helperChats(f.runtime) as [string];
    assert.ok(await until(() => helperRow(f.runtime, helper)?.status === 'completed', 8000));
    const [first, next] = runsOf(f.runtime, helper);
    assert.ok(next, 'the helper got a next slice');
    assert.equal(next!.rootRunId, first!.rootRunId, 'the next slice continues the same job');
    assert.deepEqual(
      [...new Set(f.log.filter((call) => call.helper).map((call) => call.model))],
      ['gpt-4.1-mini'],
      'every slice runs on the model the bot chose',
    );
    assert.ok(await until(() => wakes(f.runtime, f.desk.id).length === 1));
    assert.ok(
      f.log.some(
        (call) =>
          !call.helper && /Botroom helper result/.test(call.input) && /form C1/.test(call.input),
      ),
    );
    await sleep(300);
    assert.equal(wakes(f.runtime, f.desk.id).length, 1);
  },
);

test(
  'a restart after SIGKILL keeps the helper’s record: the resumed helper reports and wakes the desk once',
  T,
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'helper-bg-crash-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const ids = await crashWithHangingHelper(dir);
    assert.equal(ids.exit.signal, 'SIGKILL');
    const log: ModelCall[] = [],
      script: Script = { helper: reports(null!), parent: () => ({ text: 'Thanks.' }) };
    const runtime = await open(dir, script, log);
    t.after(() => runtime.close());
    assert.ok(
      await until(() => helperRow(runtime, ids.helper)?.status === 'completed'),
      'Pi resumed the helper and its report was accepted',
    );
    assert.ok(await until(() => wakes(runtime, ids.desk).length === 1));
    await sleep(300);
    assert.equal(wakes(runtime, ids.desk).length, 1);
    assert.ok(
      log.some(
        (call) =>
          !call.helper && /Botroom helper result/.test(call.input) && /form C1/.test(call.input),
      ),
    );
  },
);

test(
  'Stop after restart reaches the running helper of its request only, and never wakes the desk',
  T,
  async (t) => {
    const f = await fixture(t);
    f.script.helper = hangs;
    f.script.parent = asksHelper('Background read');
    await f.send('read it');
    await f.send('read it as well');
    const [earlier, helper] = helperChats(f.runtime) as [string, string];
    assert.ok(await until(() => !!f.runtime.store.run(earlier) && !!f.runtime.store.run(helper)));
    assert.equal(f.runtime.store.run(f.desk.id), undefined, 'the asking turn has ended');
    const helperCalls = f.log.filter((call) => call.helper).length;
    await f.restart();
    assert.ok(
      await until(() => !!f.runtime.store.run(earlier) && !!f.runtime.store.run(helper)),
      'Pi resumed both helpers',
    );
    assert.ok(
      await until(() => f.log.filter((call) => call.helper).length > helperCalls),
      'the resumed helper reached the provider',
    );
    await f.runtime.stop(f.desk.id);
    assert.ok(await until(() => !f.runtime.store.run(helper)), 'Stop reached it');
    assert.ok(await until(() => helperRow(f.runtime, helper)!.status === 'stopped'));
    assert.ok(f.runtime.store.run(earlier), 'the helper of an earlier request keeps reading');
    assert.equal(helperRow(f.runtime, earlier)!.status, 'running');
    await sleep(500);
    assert.equal(wakes(f.runtime, f.desk.id).length, 0);
  },
);
