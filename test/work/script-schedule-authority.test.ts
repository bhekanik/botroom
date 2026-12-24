import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { scriptWorkspace, until } from '../support/script-workspace.ts';

const go = (w: Awaited<ReturnType<typeof scriptWorkspace>>, data: Record<string, unknown> = {}) =>
  w.runtime.scriptRuns.signal({
    botId: w.bot.id,
    account: 'owner',
    name: 'check',
    event: 'go',
    data,
    labels: null,
  });

test('two schedules that share a script each keep their own run and both get an event', async (t) => {
  const w = await scriptWorkspace(t);
  w.save(`await waitForEvent('go'); return { wake: true, area: input.area };`);
  await w.fire(w.schedule({ name: 'check', input: { area: 'north' } }).id);
  await w.fire(w.schedule({ name: 'check', input: { area: 'south' } }).id);
  await until(() => w.scripts().filter((run) => run.status === 'waiting').length === 2);
  assert.equal(go(w), true);
  await until(() => w.occurrences().every((run) => run.status === 'delivered'));
  assert.match(w.inputs.join(' '), /north/);
  assert.match(w.inputs.join(' '), /south/);
});

test('a full event queue on one run does not stop the event for another', async (t) => {
  const w = await scriptWorkspace(t);
  w.save(`await waitForEvent(input.event); return { wake: true };`);
  await w.fire(w.schedule({ name: 'check', input: { event: 'never' } }).id);
  await until(() => w.scripts()[0]?.status === 'waiting');
  for (let n = 0; n < 100; n++) go(w);
  assert.throws(() => go(w), /already has 100 events/);
  await w.fire(w.schedule({ name: 'check', input: { event: 'go' } }).id);
  await until(() => w.scripts()[1]?.status === 'waiting');
  assert.deepEqual(w.runtime.scriptRuns.live(w.bot.id, 'owner')[0]?.waitingFor, ['never', 'go']);
  assert.equal(go(w), true);
  await until(() => w.occurrences()[1]?.status === 'delivered');
});

test('a part that cannot start waits before it tries again', async (t) => {
  const w = await scriptWorkspace(t);
  w.save(`await waitForEvent('go'); return { wake: true };`);
  await w.fire(w.schedule({ name: 'check' }).id);
  await until(() => w.scripts()[0]?.status === 'waiting');
  w.runtime.store.db.exec(
    "CREATE TRIGGER broken BEFORE UPDATE OF segment ON script_runs BEGIN SELECT RAISE(ABORT,'disk fault'); END",
  );
  go(w);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const { n } = w.runtime.store.db
    .prepare("SELECT COUNT(*) AS n FROM activity WHERE text LIKE '%disk fault%'")
    .get() as { n: number };
  assert.equal(n, 1);
});

test('Stop in the desk chat leaves a waiting script, and clearing the chat ends it', async (t) => {
  const w = await scriptWorkspace(t);
  w.save(`await waitForEvent('go'); return { wake: true };`);
  const { id } = w.schedule({ name: 'check' });
  await w.fire(id);
  await until(() => w.scripts()[0]?.status === 'waiting');
  await w.runtime.stop(w.desk.id);
  w.runtime.scriptRuns.tick();
  assert.equal(w.scripts()[0]?.status, 'waiting');
  assert.equal(w.occurrences()[0]?.status, 'prepared');
  go(w);
  await until(() => w.occurrences()[0]?.status === 'delivered');

  await w.fire(id);
  await until(() => w.scripts()[1]?.status === 'waiting');
  await w.runtime.clearConversation({
    botId: w.bot.id,
    account: 'owner',
    operationId: randomUUID(),
  });
  assert.equal(w.scripts().filter((run) => run.status === 'waiting').length, 0);
});

test('a script added to a reminder runs', async (t) => {
  const w = await scriptWorkspace(t);
  w.save(`return { wake: true, found: 'by the script' };`);
  const { id } = w.schedule({ name: 'check' });
  w.runtime.store.db
    .prepare(
      "INSERT INTO reminder_requests(runId,chatId,body,spec,status,scheduleId,created,kind) VALUES ('r',?,'Remind me','{}','scheduled',?,?,'reminder')",
    )
    .run(w.desk.id, id, Date.now());
  await w.fire(id);
  await until(() => w.occurrences()[0]?.status === 'delivered');
  assert.match(w.inputs[0]!, /by the script/);
  assert.equal(w.runtime.reminderRequests.isOccurrence(w.occurrences()[0]!.requestId), false);
});

test('an event that was saved just before a restart still wakes the script', async (t) => {
  const w = await scriptWorkspace(t);
  w.save(`return { wake: true, event: await waitForEvent('go') };`);
  await w.fire(w.schedule({ name: 'check' }).id);
  await until(() => w.scripts()[0]?.status === 'waiting');
  w.runtime.store.db
    .prepare(
      "INSERT INTO script_events(occurrenceId,botId,chatId,event,dataJson,at) SELECT occurrenceId,botId,chatId,'go','{\"kept\":true}',1 FROM script_runs",
    )
    .run();
  await w.restart();
  await until(() => w.occurrences()[0]?.status === 'delivered');
  assert.match(w.inputs[0]!, /kept/);
});

test('labels that arrive before the first part starts stay on the run', async (t) => {
  const w = await scriptWorkspace(t);
  w.save(`return { wake: true, nextState: { event: await waitForEvent('go') } };`);
  await w.fire(w.schedule({ name: 'check' }).id);
  await until(() => w.scripts()[0]?.status === 'waiting');
  const row = w.scripts()[0]!;
  w.runtime.store.db
    .prepare('UPDATE script_runs SET firstRunId=NULL WHERE occurrenceId=?')
    .run(row.occurrenceId);
  w.runtime.scriptRuns.signal({
    botId: w.bot.id,
    account: 'owner',
    name: 'check',
    event: 'go',
    data: {},
    labels: { integrity: 'untrusted', confidentiality: 'secret', sources: [] },
  });
  await until(() => w.occurrences()[0]?.status === 'delivered');
  const { runId } = w.occurrences()[0]!;
  assert.equal(w.runtime.store.requestLabels(runId!)?.confidentiality, 'secret');
});

test('the error text of a run that read outside data stays marked', async (t) => {
  const w = await scriptWorkspace(t);
  w.save(`const mail = await waitForEvent('mail'); throw new Error(mail.subject);`);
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
  const { id, lastError } = w.runtime.routineScripts.get(w.bot.id, 'owner', 'check')!;
  assert.match(lastError!, /Hello/);
  assert.equal(w.runtime.routineScripts.errorTaint(id), 'private');
  assert.equal(w.runtime.routineScripts.stateTaint(id), null);
  w.save('return {};');
  assert.equal(w.runtime.routineScripts.errorTaint(id), null);
});

test('a read that must finish later fails in a script and starts no bot turn of its own', async (t) => {
  const w = await scriptWorkspace(t);
  w.save(`return { wake: true, todo: await tools.ms_todo({ action: 'tasks' }) };`);
  await w.fire(w.schedule({ name: 'check' }).id);
  await until(() => w.occurrences()[0]?.status === 'delivered');
  const { n } = w.runtime.store.db
    .prepare('SELECT COUNT(*) AS n FROM action_continuations')
    .get() as { n: number };
  assert.equal(w.scripts()[0]?.status, 'failed');
  assert.match(w.scripts()[0]!.error!, /returned no data/);
  assert.equal(n, 0);
});
