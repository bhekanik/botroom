import test from 'node:test';
import assert from 'node:assert/strict';
import { ApplicationFailure } from '../../server/access/index.ts';
import { deferred, fixture, until } from '../support/helper-background-fixture.ts';
import type { ModelCall } from '../support/helper-background-fixture.ts';
import type { DelegatedTask } from '../../server/work/delegated-runs.ts';

const T = { timeout: 60_000 };
const teammateSees = (call: ModelCall) => /Request from a teammate/.test(call.input);

test(
  'an owner message queues nothing while a hand-off runs and is accepted after Stop settles it',
  T,
  async (t) => {
    const f = await fixture(t);
    const gate = deferred();
    t.after(() => gate.resolve());
    f.runtime.createBot({ name: 'PA', instructions: 'Test teammate.' }, 'owner');
    f.script.parent = (call) =>
      teammateSees(call)
        ? call.step === 0
          ? { wait: gate.promise, then: { text: 'Planned.' } }
          : undefined
        : call.step === 0
          ? { tool: ['message_bot', { bot: 'PA', message: 'Plan the week', mode: 'background' }] }
          : { text: 'PA is working on it.' };
    await f.send('Ask PA to plan the week');
    const task = () =>
      f.runtime.store.db
        .prepare("SELECT * FROM delegated_runs WHERE mode='background' ORDER BY rowid")
        .get() as DelegatedTask | undefined;
    assert.ok(
      await until(() => {
        const child = task()?.childChatId;
        return !!child && f.runtime.store.run(child)?.status === 'running';
      }),
    );
    const child = task()!.childChatId!;
    await assert.rejects(
      f.send('Add the school run, please', child),
      (error: unknown) =>
        error instanceof ApplicationFailure &&
        error.code === 'invalid_input' &&
        error.outcome === 'not_accepted' &&
        error.message ===
          'This chat is still working for another bot, so your message was not sent. Wait for it to finish, or press Stop, then send it again.',
    );
    assert.equal(
      f.runtime.store.db
        .prepare('SELECT COUNT(*) AS n FROM steering_receipts WHERE chatId=?')
        .get(child)!.n,
      0,
      'nothing was queued for the running hand-off',
    );
    await f.runtime.stop(child);
    gate.resolve();
    assert.ok(await until(() => !f.runtime.store.run(child)), 'Stop settled the hand-off');
    f.script.parent = () => ({ text: 'Updated the plan.' });
    const before = f.log.length;
    await f.send('Include the school run in the plan', child);
    assert.ok(
      f.log.slice(before).some((call) => call.input.includes('Include the school run in the plan')),
      'the next send reaches inference in the hand-off',
    );
  },
);
