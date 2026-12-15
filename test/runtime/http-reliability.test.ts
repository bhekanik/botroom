import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Dream } from '../../server/memory/dream.ts';

test('a throwing dispatch tick or nightly dream tick is logged, not thrown, and the next tick still runs (N7)', async (t) => {
  const store = new Store(':memory:');
  const execution = new Execution(store.db);
  t.after(() => {
    execution.close();
    store.close();
  });
  const logged: string[] = [];
  const bot = store.createBot({
    name: 'Worker',
    instructions: 'Help',
    provider: 'test',
    model: 'test',
  });
  store.addChat('chat', bot.id, 'Task');
  const job = execution.submit(
    { kind: 'command', command: 'fixture', args: [], workspaceId: 'scratch' },
    {
      botId: bot.id,
      chatId: 'chat',
      requestId: 'job',
      authorizingBotIds: [bot.id],
      deadline: Date.now() + 60_000,
    },
  );
  const asked = execution.job(job.id)!.status;
  store.db.prepare("UPDATE execution_jobs SET status='queued', reason='' WHERE id=?").run(job.id);
  const original = console.error;
  console.error = (line: unknown) => logged.push(String(line));
  t.after(() => {
    console.error = original;
  });
  const real = execution.activeJobs.bind(execution);
  execution.activeJobs = () => {
    throw new Error('boom in dispatch');
  };
  assert.doesNotThrow(() => execution.tick());
  assert.equal(execution.job(job.id)!.status, 'queued', 'the failed tick placed nothing');
  execution.activeJobs = real;
  execution.tick();
  assert.equal(execution.job(job.id)!.status, asked, 'the next tick handles the waiting job');
  let nights = 0;
  const dream = {
    closed: false,
    now: () => 0,
    lastPrune: 0,
    dispatchNightly() {
      if (!nights++) throw new Error('boom in dream');
    },
  };
  await assert.doesNotReject(Dream.prototype.tick.call(dream));
  await Dream.prototype.tick.call(dream);
  assert.equal(nights, 2, 'the next dream tick still dispatches');
  assert.ok(
    logged.some((l) => /boom in dispatch/.test(l)) && logged.some((l) => /boom in dream/.test(l)),
    logged.join('|'),
  );
});
