import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  fixture,
  deferred,
  until,
  ctx,
  toolResults,
} from '../support/helper-background-fixture.ts';
import type { Step } from '../support/helper-background-fixture.ts';

for (const kind of ['helper', 'delegate', 'follow'] as const) {
  test(
    `Actual ${kind} work survives Pause, disk reopen and authorized Resume without repeating a finished tool`,
    { timeout: 30000 },
    async (t) => {
      const f = await fixture(t);
      const humanGate = deferred();
      const childGate = deferred();
      t.after(() => {
        humanGate.resolve();
        childGate.resolve();
      });
      let humanStarted = false;
      let human: Awaited<ReturnType<typeof f.runtime.submit>> | undefined;
      let humanStart: Promise<unknown> | undefined;
      f.script.parent = (call) =>
        call.step === 0
          ? {
              tool: [
                'work_open',
                {
                  title: `Retain ${kind} work`,
                  doneWhen: 'The checked retained answer is returned once',
                  authority: 'read',
                },
              ],
            }
          : { text: 'The work is recorded.' };
      await f.send('Keep the original private request.');
      const root = f.runtime.store.latestRun(f.desk.id)!;
      const row = f.runtime.store.db.prepare('SELECT id,revision FROM work_items').get()!;
      assert.ok(row, JSON.stringify(await toolResults(f.runtime, f.desk.id, 'work_open')));
      const item = { id: String(row.id), revision: Number(row.revision) };
      f.runtime.workItems.executions.bind(root.id, f.runtime.workItems.executions.capture(item.id));
      const teammate =
        kind === 'delegate'
          ? f.runtime.createBot(
              { name: 'Retained teammate', instructions: 'Synthetic only.' },
              'owner',
            )
          : null;
      const final = (step: number): Step =>
        step === 0
          ? {
              tool: [
                'run_outcome',
                {
                  workItemId: item.id,
                  outcome: 'done',
                  reason: 'Checked the retained answer',
                  evidence: 'The retained answer is 42.',
                },
              ],
            }
          : { text: 'Final retained result: 42.' };
      f.script.helper = (call) =>
        call.step === 0
          ? { wait: childGate.promise, then: { tool: ['calculate', { expression: '6*7' }] } }
          : call.step === 1
            ? {
                tool: [
                  'helper_report',
                  {
                    status: 'completed',
                    summary: 'The retained answer is 42.',
                    findings: [],
                    limitations: [],
                  },
                ],
              }
            : { text: 'Reported 42.' };
      f.script.parent = (call) => {
        if (call.input.includes('Independent human question')) {
          humanStarted = true;
          return { wait: humanGate.promise, then: { text: 'Independent human answer.' } };
        }
        if (/Botroom helper result|Botroom teammate result/.test(call.input))
          return final(call.step);
        if (call.input.includes('Partial delegated work'))
          return call.step === 0
            ? { tool: ['calculate', { expression: '6*7' }] }
            : { wait: childGate.promise, then: { text: 'The teammate checked 42.' } };
        if (call.input.includes('Botroom slice'))
          return kind === 'delegate'
            ? { text: 'The teammate checked the retained calculation: 42.' }
            : final(call.step);
        if (call.input.includes('Resume the unfinished work item'))
          return kind === 'follow'
            ? final(call.step)
            : { text: 'The retained descendant still supplies the answer.' };
        if (!call.input.includes('Start the owned work.')) return { text: 'Ready.' };
        if (kind === 'helper')
          return call.step === 0
            ? {
                tool: [
                  'helper_run',
                  {
                    task: 'Read the retained synthetic answer',
                    model: { provider: 'openai', id: 'gpt-4.1' },
                    mode: 'background',
                  },
                ],
              }
            : { text: 'The helper is reading.' };
        if (kind === 'delegate')
          return call.step === 0
            ? {
                tool: [
                  'message_bot',
                  { bot: teammate!.id, message: 'Partial delegated work', mode: 'background' },
                ],
              }
            : { text: 'The teammate is working.' };
        return call.step === 0
          ? { tool: ['calculate', { expression: '6*7' }] }
          : call.step === 1
            ? {
                tool: [
                  'run_outcome',
                  {
                    outcome: 'continue',
                    reason: 'The checked answer still needs its reply',
                    nextAction: 'Return the retained answer.',
                  },
                ],
              }
            : { text: 'The checked answer still needs its reply.' };
      };
      const startHuman = () => {
        humanStart ??= f.runtime
          .submit(f.desk.id, 'Independent human question', randomUUID(), null, {
            source: 'owner',
            words: 'person',
            account: 'owner',
          })
          .then((accepted) => {
            human = accepted;
          });
        return humanStart;
      };
      const finishSlice = f.runtime.store.finishSlice.bind(f.runtime.store);
      if (kind === 'follow')
        f.runtime.store.finishSlice = (id) => {
          const result = finishSlice(id);
          queueMicrotask(() => {
            void startHuman();
          });
          return result;
        };
      const owned = await f.runtime.submit(
        f.desk.id,
        'Start the owned work.',
        `owned-${kind}`,
        { rootRunId: root.id },
        {
          source: 'internal',
          account: 'owner',
          workExecution: f.runtime.workItems.executions.capture(item.id),
        },
      );
      await owned.wait(ctx);
      if (kind !== 'follow') await startHuman();
      assert.equal(await until(() => humanStarted), true, JSON.stringify(f.log));
      if (kind === 'helper') childGate.resolve();
      const db = () => f.runtime.store.db;
      let childChat = f.desk.id;
      let reference: string;
      if (kind === 'helper') {
        assert.equal(
          await until(
            () => !!db().prepare("SELECT 1 FROM helper_runs WHERE status='completed'").get(),
          ),
          true,
          JSON.stringify(f.log),
        );
        const row = db().prepare('SELECT id,childChatId FROM helper_runs').get()!;
        childChat = String(row.childChatId);
        reference = `helper-result-${row.id}`;
      } else if (kind === 'delegate') {
        assert.equal(
          await until(
            () =>
              !!db().prepare('SELECT 1 FROM delegated_runs WHERE childChatId IS NOT NULL').get(),
          ),
          true,
          JSON.stringify(f.log),
        );
        childChat = String(
          db().prepare('SELECT childChatId FROM delegated_runs').get()!.childChatId,
        );
        assert.equal(
          await until(
            async () => (await toolResults(f.runtime, childChat, 'calculate')).length === 1,
          ),
          true,
        );
        reference = `delegate-result-${db().prepare('SELECT id FROM delegated_runs').get()!.id}`;
      } else {
        assert.equal(
          await until(
            () => !!db().prepare("SELECT 1 FROM run_follow_through WHERE status='pending'").get(),
          ),
          true,
        );
        const source = db()
          .prepare("SELECT sourceRunId FROM run_follow_through WHERE status='pending'")
          .get()!;
        reference = `slice-${root.id}-after-${source.sourceRunId}`;
      }
      assert.equal(
        db().prepare('SELECT COUNT(*) AS n FROM runs WHERE requestId=?').get(reference)!.n,
        0,
      );
      const humanRun = f.runtime.store.latestRun(f.desk.id)!;
      const beforeEffects = (await toolResults(f.runtime, childChat, 'calculate')).length;
      assert.equal(beforeEffects, 1);
      const originalBindings = f.runtime.workItems.executions.runs(item.id);
      const paused = await f.runtime.workControls.pause('owner', item.id, {
        operationId: `pause-${kind}`,
        expectedRevision: Number(
          db().prepare('SELECT revision FROM work_items WHERE id=?').get(item.id)!.revision,
        ),
      });
      assert.equal(paused.item.status, 'paused');
      assert.equal(
        db().prepare('SELECT status FROM runs WHERE id=?').get(humanRun.id)!.status,
        'running',
      );
      assert.equal(
        db().prepare('SELECT COUNT(*) AS n FROM runs WHERE requestId=?').get(reference)!.n,
        0,
      );
      humanGate.resolve();
      await human!.wait(ctx);
      await f.restart();
      assert.equal(
        db().prepare('SELECT status FROM work_items WHERE id=?').get(item.id)!.status,
        'paused',
      );
      assert.equal(
        db().prepare('SELECT COUNT(*) AS n FROM runs WHERE requestId=?').get(reference)!.n,
        0,
      );
      childGate.resolve();
      const input = { operationId: `resume-${kind}`, expectedRevision: paused.item.revision };
      await f.runtime.workControls.resume('owner', item.id, input);
      await f.runtime.workControls.resume('owner', item.id, input);
      assert.equal(
        await until(
          () =>
            db().prepare('SELECT status FROM work_items WHERE id=?').get(item.id)?.status ===
            'done',
        ),
        true,
      );
      assert.equal((await toolResults(f.runtime, childChat, 'calculate')).length, 1);
      assert.equal(f.runtime.workItems.executions.held(root.id), true);
      for (const binding of originalBindings) {
        const retained = f.runtime.workItems.executions.forRun(binding.runId);
        assert.equal(retained?.workItemId, item.id);
        assert.equal(retained?.generation, binding.generation);
      }
      assert.equal(f.runtime.workItems.executions.reference(reference)?.generation, 0);
      assert.equal(f.runtime.workItems.executions.resultScope(reference)?.generation, 1);
      assert.equal(
        await until(async () =>
          (await f.runtime.transcript(f.desk.id)).entries.some((entry) =>
            JSON.stringify(entry.model).includes('Final retained result: 42.'),
          ),
        ),
        true,
      );
      const finalReplies = (await f.runtime.monitor(f.desk.id)).entries
        .flatMap((entry) => entry.model ?? [])
        .filter(
          (message) =>
            message.role === 'assistant' &&
            JSON.stringify(message.content).includes('Final retained result: 42.'),
        );
      assert.equal(finalReplies.length, 1);
      const resultRuns = db()
        .prepare('SELECT rootRunId FROM runs WHERE requestId=?')
        .all(reference);
      assert.equal(resultRuns.length, 1);
      assert.ok(resultRuns.every((run) => run.rootRunId === root.id));
    },
  );
}
