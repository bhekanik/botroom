import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  fixture,
  deferred,
  until,
  ctx,
  toolResults,
  wakes,
} from '../support/helper-background-fixture.ts';
import type { Fixture, Step } from '../support/helper-background-fixture.ts';

async function openWork(f: Fixture) {
  f.script.parent = (call) =>
    call.step === 0
      ? {
          tool: [
            'work_open',
            {
              title: 'Checked answer',
              doneWhen: 'Return the checked answer once',
              authority: 'read',
            },
          ],
        }
      : { text: 'The work is recorded.' };
  await f.send('Keep this unfinished work.');
  assert.ok(await until(() => !f.runtime.store.run(f.desk.id)));
  const item = f.runtime.workItems.forChat(f.desk.id, 'owner')[0]!;
  return { item, root: f.runtime.store.latestRun(f.desk.id)! };
}

function finish(itemId: string, step: number): Step {
  return step === 0
    ? {
        tool: [
          'run_outcome',
          {
            workItemId: itemId,
            outcome: 'done',
            reason: 'Checked the answer',
            evidence: 'The retained answer is 42.',
          },
        ],
      }
    : { text: 'Final checked answer: 42.' };
}

test(
  'a pending target nudge survives Pause and disk reopen without binding or aborting an unrelated person turn',
  { timeout: 30000 },
  async (t) => {
    const f = await fixture(t);
    const { item } = await openWork(f);
    const humanGate = deferred();
    t.after(() => humanGate.resolve());
    let humanStarted = false;
    let human: Awaited<ReturnType<typeof f.runtime.submit>> | undefined;
    f.script.parent = (call) => {
      if (call.input.includes('Independent person turn')) {
        humanStarted = true;
        return { wait: humanGate.promise, then: { text: 'Independent answer.' } };
      }
      if (call.input.includes('interrupted work item')) return finish(item.id, call.step);
      return { text: 'Side answer.' };
    };
    const finishSlice = f.runtime.store.finishSlice.bind(f.runtime.store);
    f.runtime.store.finishSlice = (id) => {
      const result = finishSlice(id);
      queueMicrotask(() => {
        void f.runtime
          .submit(f.desk.id, 'Independent person turn', randomUUID(), null, {
            source: 'owner',
            words: 'person',
            account: 'owner',
          })
          .then((accepted) => {
            human = accepted;
          });
      });
      return result;
    };
    await f.send('A side question.');
    assert.ok(await until(() => humanStarted && !!human));
    const db = () => f.runtime.store.db;
    const pending = db()
      .prepare("SELECT sourceRunId,rootRunId FROM run_follow_through WHERE status='pending'")
      .get()!;
    assert.ok(pending);
    const reference = `slice-${pending.rootRunId}-after-${pending.sourceRunId}`;
    assert.equal(f.runtime.workItems.executions.reference(reference)?.workItemId, item.id);
    assert.equal(f.runtime.workItems.executions.forRun(String(pending.sourceRunId)), undefined);
    const humanRun = f.runtime.store.latestRun(f.desk.id)!;
    const paused = await f.runtime.workControls.pause('owner', item.id, {
      operationId: 'pause-nudge',
      expectedRevision: item.revision,
    });
    assert.equal(paused.item.status, 'paused');
    assert.equal(
      db().prepare('SELECT status FROM runs WHERE id=?').get(humanRun.id)!.status,
      'running',
    );
    assert.equal(
      db()
        .prepare('SELECT status FROM run_follow_through WHERE sourceRunId=?')
        .get(String(pending.sourceRunId))!.status,
      'work_held',
    );
    humanGate.resolve();
    await human!.wait(ctx);
    assert.ok(await until(() => !f.runtime.store.run(f.desk.id)));
    await f.restart();
    assert.equal(
      db().prepare('SELECT COUNT(*) AS n FROM runs WHERE requestId=?').get(reference)!.n,
      0,
    );
    const input = { operationId: 'resume-nudge', expectedRevision: paused.item.revision };
    await f.runtime.workControls.resume('owner', item.id, input);
    await f.runtime.workControls.resume('owner', item.id, input);
    await f.runtime.wake.tick();
    assert.ok(
      await until(
        () =>
          db().prepare('SELECT status FROM work_items WHERE id=?').get(item.id)?.status === 'done',
      ),
    );
    assert.equal(
      db().prepare('SELECT COUNT(*) AS n FROM runs WHERE requestId=?').get(reference)!.n,
      1,
    );
    const admitted = db().prepare('SELECT id FROM runs WHERE requestId=?').get(reference)!;
    assert.deepEqual(
      { ...f.runtime.workItems.executions.forRun(String(admitted.id)) },
      { workItemId: item.id, generation: 1 },
    );
    assert.equal(f.runtime.workItems.executions.forRun(String(pending.sourceRunId)), undefined);
  },
);

for (const timing of ['before selection', 'after selection'] as const)
  test(
    `an owned helper pending ${timing} excludes nudge admission and its actual result returns once`,
    { timeout: 30000 },
    async (t) => {
      const helperGate = deferred();
      t.after(() => helperGate.resolve());
      const f = await fixture(t);
      const { item, root } = await openWork(f);
      let stage = 'start helper';
      if (process.env.BOTROOM_NUDGE_DIAGNOSTICS === '1') {
        const diagnostic = setTimeout(() => {
          try {
            process.stderr.write(
              `${JSON.stringify({ timing, stage, root, runs: f.runtime.store.db.prepare('SELECT r.id,r.rootRunId,r.status,r.requestId,o.source FROM runs r LEFT JOIN run_origins o ON o.runId=r.id').all(), helpers: f.runtime.store.db.prepare('SELECT id,parentRunId,rootRunId,mode,status FROM helper_runs').all(), calls: f.log })}\n`,
            );
          } catch (error) {
            process.stderr.write(`Nudge diagnostic unavailable: ${String(error)}\n`);
          }
        }, 25000);
        diagnostic.unref();
        t.after(() => clearTimeout(diagnostic));
      }
      f.script.helper = (call) =>
        call.step === 0
          ? {
              wait: helperGate.promise,
              then: {
                tool: [
                  'helper_report',
                  { status: 'completed', summary: 'Checked 42.', findings: [], limitations: [] },
                ],
              },
            }
          : { text: 'Reported.' };
      f.script.parent = (call) => {
        if (call.input.includes('Botroom helper result')) return finish(item.id, call.step);
        if (call.input.includes('Start the owned helper'))
          return call.step === 0
            ? {
                tool: [
                  'helper_run',
                  {
                    task: 'Check the synthetic answer',
                    model: { provider: 'openai', id: 'gpt-4.1' },
                    mode: 'background',
                  },
                ],
              }
            : { text: 'The helper is working.' };
        if (call.input.includes('interrupted work item')) return { text: 'Duplicate nudge.' };
        return { text: 'The side answer.' };
      };
      const startHelper = async () =>
        await (
          await f.runtime.submit(
            f.desk.id,
            'Start the owned helper',
            randomUUID(),
            { rootRunId: root.id },
            {
              source: 'internal',
              account: 'owner',
              workExecution: f.runtime.workItems.executions.capture(item.id),
            },
          )
        ).wait(ctx);
      let helperStarted: Promise<unknown> | undefined;
      if (timing === 'before selection') await startHelper();
      else {
        const resume = f.runtime.workItems.resume.bind(f.runtime.workItems);
        f.runtime.workItems.resume = (...args) => {
          const selected = resume(...args);
          if (selected?.action === 'nudge')
            queueMicrotask(() => {
              helperStarted = startHelper();
            });
          return selected;
        };
        await f.send('A side question before the helper starts.');
        assert.ok(await until(() => !!helperStarted));
        await helperStarted;
      }
      assert.ok(
        await until(
          () =>
            !!f.runtime.store.db.prepare("SELECT 1 FROM helper_runs WHERE status='running'").get(),
        ),
      );
      stage = 'side question';
      if (timing === 'before selection') await f.send('A side question while the helper works.');
      assert.ok(await until(() => !f.runtime.store.run(f.desk.id)));
      assert.equal(
        f.runtime.store.db
          .prepare('SELECT COUNT(*) AS n FROM work_item_nudges WHERE workItemId=?')
          .get(item.id)!.n,
        timing === 'before selection' ? 0 : 1,
      );
      assert.equal(f.log.filter((call) => call.input.includes('interrupted work item')).length, 0);
      helperGate.resolve();
      stage = 'helper result';
      assert.ok(
        await until(() => wakes(f.runtime, f.desk.id).some((run) => run.status === 'completed')),
      );
      assert.equal(wakes(f.runtime, f.desk.id).length, 1);
      assert.equal(
        f.runtime.store.db.prepare('SELECT status FROM work_items WHERE id=?').get(item.id)!.status,
        'done',
      );
      assert.equal((await toolResults(f.runtime, f.desk.id, 'run_outcome')).length, 1);
    },
  );
