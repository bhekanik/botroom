import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fixture,
  hangs,
  helperChats,
  helperRow,
  toolResults,
  until,
} from '../support/helper-background-fixture.ts';

const T = { timeout: 60_000 };
const SAFETY_STOP =
  'Botroom stopped after 50 helper and teammate runs in this conversation. That is a safety stop, not a limit on helpers or teammates. Send the next task on its own.';

test('helpers and teammates spend from one cap of 50 child runs per request', T, async (t) => {
  const f = await fixture(t);
  f.runtime.createBot({ name: 'PA', instructions: 'Test teammate.' }, 'owner');
  f.script.helper = hangs;
  f.script.parent = (call) => {
    if (call.step === 0) {
      const { rootRunId } = f.runtime.store.run(f.desk.id)!;
      const insert = f.runtime.store.db.prepare(
        "INSERT INTO delegated_runs (id, rootRunId, parentChatId, targetBotId, requestId, status, startedAt) VALUES (?,?,?,?,?,'completed',0)",
      );
      for (let i = 0; i < 48; i++)
        insert.run(`earlier-${i}`, rootRunId, f.desk.id, 'earlier-bot', `delegate-earlier-${i}`);
      return {
        tool: [
          'helper_run',
          { task: 'Read the first portal', model: { provider: 'openai', id: 'gpt-4.1' } },
        ],
      };
    }
    if (call.step === 1)
      return {
        tool: [
          'helper_run',
          { task: 'Read the second portal', model: { provider: 'openai', id: 'gpt-4.1' } },
        ],
      };
    if (call.step === 2)
      return {
        tool: [
          'helper_run',
          { task: 'Read the third portal', model: { provider: 'openai', id: 'gpt-4.1' } },
        ],
      };
    if (call.step === 3) return { tool: ['message_bot', { bot: 'PA', message: 'Anything?' }] };
    return { text: 'Stopped here.' };
  };
  await f.send('Read three portals and ask PA');
  assert.ok(await until(() => !f.runtime.store.run(f.desk.id)));
  const results = await toolResults(f.runtime, f.desk.id, 'helper_run');
  assert.equal(results.length, 3);
  assert.match(results[0]!, /started/, 'the 49th run fits');
  assert.match(results[1]!, /started/, 'the 50th run fits');
  assert.ok(results[2]!.includes(SAFETY_STOP), 'the 51st is refused with the safety stop');
  assert.equal(helperChats(f.runtime).length, 2, 'the refused helper opened no chat');
  assert.ok(
    (await toolResults(f.runtime, f.desk.id, 'message_bot')).join('\n').includes(SAFETY_STOP),
    'a teammate is refused by the same cap',
  );
});

test('Stop reaches a helper that is mid-run while its asker is still working', T, async (t) => {
  const f = await fixture(t);
  f.script.helper = (call) =>
    call.step === 0 ? { tool: ['calculate', { expression: '2+2' }] } : { hang: true };
  f.script.parent = (call) =>
    call.step === 0
      ? {
          tool: ['helper_run', { task: 'Long read', model: { provider: 'openai', id: 'gpt-4.1' } }],
        }
      : { hang: true };
  void f.send('Read it and keep working');
  assert.ok(await until(() => helperChats(f.runtime).length === 1));
  const [helper] = helperChats(f.runtime) as [string];
  assert.ok(
    await until(() => f.log.some((c) => c.helper && c.step === 1)),
    'the helper is past its first step',
  );
  assert.ok(f.runtime.store.run(f.desk.id), 'the asker is still running');
  await f.runtime.stop(f.desk.id);
  assert.ok(await until(() => !f.runtime.store.run(helper)), 'Stop reached the running helper');
  assert.ok(await until(() => helperRow(f.runtime, helper)!.status === 'stopped'));
  assert.equal(helperRow(f.runtime, helper)!.status, 'stopped');
});
