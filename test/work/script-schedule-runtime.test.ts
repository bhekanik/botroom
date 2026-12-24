import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptWorkspace, until } from '../support/script-workspace.ts';

test('a scheduled script with nothing to report ends without a bot turn', async (t) => {
  const w = await scriptWorkspace(t);
  w.save(`
    const sum = await tools.calculate({ expression: (state?.total ?? 0) + ' + ' + input.add });
    return { nextState: { total: Number(sum.result) } };
  `);
  const { id } = w.schedule({ name: 'check', input: { add: 4 } });
  await w.fire(id);
  await until(() => w.occurrences()[0]?.status === 'quiet');
  await w.fire(id);
  await until(() => w.occurrences()[1]?.status === 'quiet');

  assert.deepEqual(w.runtime.routineScripts.get(w.bot.id, 'owner', 'check')?.state, { total: 8 });
  assert.equal(w.runtime.routineScripts.get(w.bot.id, 'owner', 'check')?.successCount, 2);
  assert.deepEqual(w.inputs, [], 'no model call for a quiet script');
  const [run] = w.scripts();
  assert.equal(run?.status, 'finished');
  assert.equal(run?.code, '', 'a settled run keeps no code');
  assert.equal(
    (w.runtime.store.db.prepare('SELECT COUNT(*) AS n FROM script_calls').get() as { n: number }).n,
    0,
  );
});

test('a script result with wake starts the bot once and its reply reaches the desk', async (t) => {
  const w = await scriptWorkspace(t);
  w.save(`return { wake: true, changed: ['invoice 12'] };`);
  await w.fire(w.schedule({ name: 'check' }).id);
  await until(() => w.occurrences()[0]?.status === 'delivered');
  assert.equal(w.inputs.length, 1);
  assert.match(w.inputs[0]!, /Tell me about changes/);
  assert.match(w.inputs[0]!, /already ran for this occurrence/);
  assert.match(w.inputs[0]!, /invoice 12/);
  const entries = (await w.runtime.transcript(w.desk.id)).entries;
  assert.equal(entries.filter((entry) => entry.kind === 'botroom.schedule-reply').length, 1);
});

test('a script that fails or no longer exists starts the bot with the reason', async (t) => {
  const w = await scriptWorkspace(t);
  w.save(`log('step one'); throw new Error('The price field is gone.');`);
  const broken = w.schedule({ name: 'check' });
  await w.fire(broken.id);
  await until(() => w.occurrences()[0]?.status === 'delivered');
  assert.match(w.inputs[0]!, /did not finish: .*The price field is gone\..*step one/);
  assert.equal(w.runtime.routineScripts.get(w.bot.id, 'owner', 'check')?.failureCount, 1);

  const missing = w.schedule({ name: 'gone' });
  await w.fire(missing.id);
  await until(() => w.occurrences()[1]?.status === 'delivered');
  assert.match(w.inputs[1]!, /The script no longer exists/);
});

test('a waiting script survives a restart, keeps its version and does not start the bot', async (t) => {
  const w = await scriptWorkspace(t);
  w.save(`
    const first = await tools.calculate({ expression: '20 + 1' });
    const event = await waitForEvent('go');
    return { wake: true, first: Number(first.result), event, version: 'one' };
  `);
  const { id } = w.schedule({ name: 'check' });
  await w.fire(id);
  await until(() => w.scripts()[0]?.status === 'waiting');
  w.save(`return { wake: true, version: 'two' };`);
  await w.restart();
  await until(() => w.scripts()[0]?.status === 'waiting');
  assert.deepEqual(w.inputs, [], 'a restart must not start a model turn for a script');
  assert.equal(w.occurrences()[0]?.status, 'prepared');

  const [live] = w.runtime.scriptRuns.live(w.bot.id, 'owner');
  assert.equal(live?.status, 'waiting');
  assert.deepEqual(live?.waitingFor, ['go']);

  assert.equal(
    w.runtime.scriptRuns.signal({
      botId: w.bot.id,
      account: 'owner',
      name: 'check',
      event: 'go',
      data: { answer: 'yes' },
      labels: null,
    }),
    true,
  );
  await until(() => w.occurrences()[0]?.status === 'delivered');
  assert.equal(w.inputs.length, 1);
  assert.match(w.inputs[0]!, /21/);
  assert.match(w.inputs[0]!, /answer/);
  assert.match(w.inputs[0]!, /one/);
  assert.doesNotMatch(w.inputs[0]!, /version[^,}]*two/);
});

test('a sleeping script continues by itself when its time comes', async (t) => {
  const w = await scriptWorkspace(t);
  w.save(`await sleep(400); return { wake: true, woke: 'on time' };`);
  await w.fire(w.schedule({ name: 'check' }).id);
  await until(() => {
    const row = w.scripts()[0];
    return row?.status === 'waiting' || (row?.segment ?? 0) >= 2;
  });
  await until(() => w.occurrences()[0]?.status === 'delivered');
  assert.equal(w.scripts()[0]?.segment, 2);
  assert.match(w.inputs[0]!, /on time/);
});

test('a script keeps one open run and a pause ends it', async (t) => {
  const w = await scriptWorkspace(t);
  w.save(`await sleep(3600000); return { wake: true };`);
  const { id } = w.schedule({ name: 'check' });
  await w.fire(id);
  await until(() => w.scripts()[0]?.status === 'waiting');
  await w.fire(id);
  await until(() => w.occurrences()[1]?.status === 'quiet');
  assert.equal(w.scripts().length, 1);

  w.runtime.automation.setEnabled(id, false);
  w.runtime.scriptRuns.tick();
  await until(() => w.occurrences()[0]?.status === 'cancelled');
  assert.equal(w.scripts()[0]?.status, 'cancelled');
  assert.deepEqual(w.inputs, []);
});

test('a run does not overwrite state that changed while it waited', async (t) => {
  const w = await scriptWorkspace(t);
  w.save(`await waitForEvent('go'); return { nextState: { by: 'old run' } };`);
  await w.fire(w.schedule({ name: 'check' }).id);
  await until(() => w.scripts()[0]?.status === 'waiting');
  w.runtime.routineScripts.recordRun(w.bot.id, 'owner', 'check', {
    status: 'ok',
    durationMs: 1,
    nextState: { by: 'newer run' },
  });
  w.runtime.scriptRuns.signal({
    botId: w.bot.id,
    account: 'owner',
    name: 'check',
    event: 'go',
    data: {},
    labels: null,
  });
  await until(() => w.occurrences()[0]?.status === 'quiet');
  assert.deepEqual(w.runtime.routineScripts.get(w.bot.id, 'owner', 'check')?.state, {
    by: 'newer run',
  });
});

test('untrusted input stays marked through the wait, the bot turn and the saved state', async (t) => {
  const w = await scriptWorkspace(t);
  w.save(`const mail = await waitForEvent('mail'); return { wake: true, nextState: { mail } };`);
  await w.fire(w.schedule({ name: 'check' }).id);
  await until(() => w.scripts()[0]?.status === 'waiting');
  w.runtime.scriptRuns.signal({
    botId: w.bot.id,
    account: 'owner',
    name: 'check',
    event: 'mail',
    data: { subject: 'Hello' },
    labels: { integrity: 'untrusted', confidentiality: 'private', sources: [] },
  });
  await until(() => w.occurrences()[0]?.status === 'delivered');
  const { runId } = w.occurrences()[0]!;
  assert.equal(w.runtime.store.requestLabels(runId!)?.integrity, 'untrusted');
  const { id } = w.runtime.routineScripts.get(w.bot.id, 'owner', 'check')!;
  assert.equal(w.runtime.routineScripts.stateTaint(id), 'private');
});

test('a script that needs an approval leaves no card and hands the task to the bot', async (t) => {
  const w = await scriptWorkspace(t);
  w.save(
    `const mail = await waitForEvent('mail'); return await tools.web_read({ url: 'https://never-given.example/' + mail.token });`,
  );
  await w.fire(w.schedule({ name: 'check' }).id);
  await until(() => w.scripts()[0]?.status === 'waiting');
  w.runtime.scriptRuns.signal({
    botId: w.bot.id,
    account: 'owner',
    name: 'check',
    event: 'mail',
    data: { token: 'abc' },
    labels: { integrity: 'untrusted', confidentiality: 'secret', sources: [] },
  });
  await until(() => w.occurrences()[0]?.status === 'delivered');
  assert.equal(w.scripts()[0]?.status, 'failed');
  assert.match(w.scripts()[0]!.error!, /web_read|Policy/);
  assert.equal(
    (w.runtime.store.db.prepare('SELECT COUNT(*) AS n FROM policy_cards').get() as { n: number }).n,
    0,
  );
});

test('deleting the script ends its waiting run', async (t) => {
  const w = await scriptWorkspace(t);
  w.save(`await waitForEvent('go'); return { wake: true };`);
  await w.fire(w.schedule({ name: 'check' }).id);
  await until(() => w.scripts()[0]?.status === 'waiting');
  w.runtime.routineScripts.remove(w.bot.id, 'owner', 'check');
  w.runtime.scriptRuns.tick();
  await until(() => w.occurrences()[0]?.status === 'cancelled');
  assert.deepEqual(w.inputs, []);
});
