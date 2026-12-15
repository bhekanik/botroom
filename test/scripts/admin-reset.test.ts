import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createRuntime } from '../../server/runtime/compose.ts';
import { ScheduleRuns } from '../../server/work/schedules/schedule-runs.ts';
import { KEEP, PARTIAL, DELETE, dataTables } from '../../server/store/table-classification.ts';
import { acquireCoordinatorLock } from '../../server/store/coordinator-lock.ts';
import type { TestContext } from 'node:test';
import type { SQLInputValue } from 'node:sqlite';

const exec = promisify(execFile);
const script = new URL('../../scripts/admin/reset-workspace-content.mjs', import.meta.url).pathname;
type JobView = { inherited: boolean };
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);
const options = () => {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = () => {
    throw new Error('No model calls in this fixture.');
  };
  return {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
  };
};
const hash = async (path: string) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
const rows = (db: DatabaseSync, sql: string, ...args: SQLInputValue[]) =>
  db.prepare(sql).all(...args) as Record<string, string>[];

async function workspace(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-reset-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const runtime = await createRuntime(dir, options());
  const { store } = runtime;
  store.setTimezone('Europe/London', { actor: 'human' });
  runtime.cloud.homeLabels.ensure('fixture-home', true);
  runtime.cloud.homeLabels.join('fixture-home', {
    integrity: 'untrusted',
    confidentiality: 'secret',
  });
  const a = runtime.createBot({
    name: 'Alpha',
    instructions: 'Alpha job.',
    face: { v: 1, body: 'cloud', color: 'teal', eyes: 'pill', eyeScale: 1 },
  });
  const b = runtime.createBot({ name: 'Beta' });
  runtime.backgroundModels.set(
    'owner',
    'dream',
    { provider: runtime.models[0]!.provider, model: runtime.models[0]!.id },
    { expectedRevision: 0 },
  );
  const chat = await runtime.createChat(a.id, 'Plans');
  const operationId = randomUUID(),
    runId = randomUUID();
  store.db.exec('BEGIN IMMEDIATE');
  runtime.chatOperationReferences.bind({
    account: 'owner',
    operationId,
    chatId: chat.id,
    payloadHash: 'a'.repeat(64),
    nativeRequestId: randomUUID(),
    ownerKind: 'run',
    ownerId: runId,
    createdAt: Date.now(),
  });
  store.db.exec('COMMIT');
  runtime.requestDispatches.claim([runId], {
    taskId: 1,
    kind: 'pi.generation',
    phase: 'request',
    version: 1,
    attempt: 1,
    cutoff: 1,
    compacted: null,
    provider: 'fixture',
    model: 'fixture',
  });
  await runtime.createChat(b.id, 'Other');
  runtime.preferences.change(
    { botId: a.id, setting: 'responsibility', value: 'Alpha new job.' },
    'human',
  );
  runtime.knowledge.save(a.id, { note: { title: 'Fact', body: 'Alpha knows this.' } });
  const schedule = runtime.automation.create(
    { chatId: chat.id, prompt: 'Check in', spec: { type: 'interval', minutes: 60 } },
    { reviewed: true },
  );
  const schedules = new ScheduleRuns(store);
  schedules.prepare({
    requestId: 'reset-schedule',
    scheduleId: schedule.id,
    deliveryChatId: chat.id,
    taskChatId: chat.id,
    account: 'owner',
    scope: 'fixture',
    scheduleState: '{}',
    prompt: 'Private scheduled responsibility',
    model: {},
  });
  const run = store.beginRun(chat.id, 'reset-schedule')!;
  store.db
    .prepare('INSERT INTO public_research_contexts VALUES (?,?,?,?,?,?,?,?,?)')
    .run(
      'research-helper',
      chat.id,
      run.id,
      run.rootRunId,
      a.id,
      'owner',
      'research-card',
      'Private research brief',
      Date.now() + 60000,
    );
  store.db
    .prepare('INSERT INTO public_research_authorizations VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(
      'research-authorization',
      'exact-public-brief',
      chat.id,
      run.id,
      run.rootRunId,
      a.id,
      'owner',
      'Public research brief',
      Date.now() + 60000,
      'isolated-model',
      'Public topic.',
      null,
      Date.now(),
    );
  schedules.admitted('reset-schedule', run.id);
  schedules.reply(run.id, {
    role: 'assistant',
    content: [{ type: 'text', text: 'Private scheduled result' }],
    timestamp: 1,
  });
  schedules.finish('reset-schedule', 'delivered', 'fixture-entry', run.id);
  store.finishRun(run.id, 'completed');
  await runtime.attachments.upload({
    chatId: chat.id,
    accountId: 'owner',
    id: randomUUID(),
    name: 'photo.png',
    mime: 'image/png',
    bytes: png,
  });
  const global = runtime.policy.save({
    rule: { scope: 'global', action: 'shell', decision: 'deny' },
    expectedRevision: runtime.policy.revision,
  });
  runtime.policy.save({
    rule: { scope: 'bot', botId: a.id, action: 'shell', decision: 'deny' },
    expectedRevision: runtime.policy.revision,
  });
  store.db
    .prepare(
      'INSERT INTO execution_workers(id,name,tokenHash,capabilities,bots) VALUES (?,?,?,?,?)',
    )
    .run(randomUUID(), 'Laptop', 'hash', '["file:read"]', '["*"]');
  store.db.prepare('INSERT INTO native_skill_scopes VALUES (?,?,?)').run(`bot:${a.id}`, 1, '{}');
  store.db.prepare('INSERT INTO native_skill_scopes VALUES (?,?,?)').run('workspace', 1, '{}');
  await runtime.close();
  const access = new DatabaseSync(join(dir, 'access.sqlite'));
  access.exec("CREATE TABLE user(id TEXT); INSERT INTO user VALUES ('owner')");
  access.close();
  return { dir, a, b, chat, schedule, operationId, globalRuleId: global.savedRuleId };
}

test('dry run reports counts and changes nothing', async (t) => {
  const { dir } = await workspace(t);
  const before = await hash(join(dir, 'app.sqlite'));
  const { stdout } = await exec(process.execPath, [script, '--data-dir', dir, '--dry-run']);
  assert.match(stdout, /^DRY RUN/);
  assert.match(stdout, /^bots \| delete \| 2 \| 2 \| 0$/m);
  assert.match(stdout, /^public_research_contexts \| delete \| 1 \| 1 \| 0$/m);
  assert.match(stdout, /^public_research_authorizations \| delete \| 1 \| 1 \| 0$/m);
  assert.match(stdout, /^execution_workers \| keep \| 1 \| 0 \| 1$/m);
  assert.match(stdout, /^preference_audit \| partial \| 3 \| 1 \| 2$/m);
  assert.match(stdout, /knowledge notes 1, attachments 1/);
  assert.equal(await hash(join(dir, 'app.sqlite')), before);
  const db = new DatabaseSync(join(dir, 'app.sqlite'), { readOnly: true });
  assert.equal(rows(db, 'SELECT * FROM bots').length, 2);
  db.close();
});

test('clear deletes exactly the content and keeps accounts, workers, settings, global policy and skills', async (t) => {
  const { dir, a, operationId, globalRuleId } = await workspace(t);
  const before = new DatabaseSync(join(dir, 'app.sqlite'), { readOnly: true });
  try {
    const classified = [...Object.keys(KEEP), ...Object.keys(PARTIAL), ...DELETE];
    assert.equal(new Set(classified).size, classified.length, 'a table is classified twice');
    assert.deepEqual(
      dataTables(before).filter((name) => !classified.includes(name)),
      [],
    );
  } finally {
    before.close();
  }
  const accessHash = await hash(join(dir, 'access.sqlite'));
  await assert.rejects(
    exec(process.execPath, [script, '--data-dir', dir]),
    /--dry-run first, then --yes/,
  );
  const { stdout } = await exec(process.execPath, [script, '--data-dir', dir, '--yes']);
  assert.match(stdout, /^CLEARED/);

  const db = new DatabaseSync(join(dir, 'app.sqlite'), { readOnly: true });
  for (const table of DELETE) {
    if (rows(db, "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", table).length)
      assert.equal(rows(db, `SELECT * FROM "${table}"`).length, 0, table);
  }
  assert.equal(rows(db, 'SELECT timezone FROM workspace_settings')[0]!.timezone, 'Europe/London');
  assert.deepEqual(
    rows(db, 'SELECT setting FROM preference_audit ORDER BY setting').map((r) => r.setting),
    ['background_models:dream:owner', 'timezone'],
  );
  assert.equal(rows(db, 'SELECT * FROM execution_workers').length, 1);
  assert.deepEqual(
    rows(db, 'SELECT * FROM computer_home_labels').map((row) => ({ ...row })),
    [{ home: 'fixture-home', integrity: 'untrusted', confidentiality: 'secret' }],
  );
  assert.deepEqual(
    rows(db, 'SELECT * FROM chat_operation_identities').map((row) => ({ ...row })),
    [{ account: 'owner', operationId }],
  );
  assert.equal(rows(db, 'SELECT * FROM chat_operation_references').length, 0);
  assert.equal(rows(db, 'SELECT * FROM operation_request_dispatches').length, 0);
  assert.deepEqual(
    rows(db, 'SELECT id FROM policy_rules').map((r) => r.id),
    [globalRuleId],
  );
  assert.ok(
    rows(db, "SELECT * FROM policy_audit WHERE event='rule_revoked'").some(
      (r) => JSON.parse(r.payload!).before.botId === a.id,
    ),
    'bot rule revoked with audit',
  );
  assert.deepEqual(
    rows(db, 'SELECT scope FROM native_skill_scopes').map((r) => r.scope),
    ['workspace'],
  );
  assert.ok(rows(db, 'SELECT * FROM native_skill_versions').length > 0);
  db.close();

  assert.deepEqual(await readdir(join(dir, 'knowledge')), []);
  assert.deepEqual(await readdir(join(dir, 'attachments')), []);
  for (const name of ['pi.sqlite', 'pi.sqlite-wal', 'pi.sqlite-shm'])
    assert.equal(existsSync(join(dir, name)), false, name);
  assert.equal(await hash(join(dir, 'access.sqlite')), accessHash);
  assert.equal(existsSync(join(dir, 'coordinator.lock')), false);
  await (await acquireCoordinatorLock(join(dir, 'coordinator.lock'), { log() {} })).release();

  const runtime = await createRuntime(dir, options());
  t.after(() => runtime.close());
  const snapshot = await runtime.snapshot();
  assert.equal(snapshot.bots.length, 0);
  assert.equal(snapshot.chats.length, 0);
  assert.equal(snapshot.schedules.length, 0);
  assert.equal((snapshot.backgroundModels.dream as JobView).inherited, false);
  assert.equal(snapshot.workers.length, 1);
  assert.equal(snapshot.settings.timezone, 'Europe/London');
});

test(
  'clear refuses while a coordinator runs, and on an unclassified table',
  { timeout: 60000 },
  async (t) => {
    const { dir } = await workspace(t);
    const lockPath = join(dir, 'coordinator.lock');
    const coordinator = await acquireCoordinatorLock(lockPath, { log() {} });
    await assert.rejects(
      exec(process.execPath, [script, '--data-dir', dir, '--yes']),
      /Another coordinator owns this data directory\. Stop botroom\.service/,
    );
    await coordinator.release();
    const db = new DatabaseSync(join(dir, 'app.sqlite'));
    db.exec('CREATE TABLE future_feature(id TEXT)');
    db.close();
    await assert.rejects(
      exec(process.execPath, [script, '--data-dir', dir, '--yes']),
      /Unclassified tables: future_feature/,
    );
    assert.equal(existsSync(lockPath), false, 'a refused clear never takes the lock');
    const check = new DatabaseSync(join(dir, 'app.sqlite'), { readOnly: true });
    assert.equal(rows(check, 'SELECT * FROM bots').length, 2);
    check.close();
  },
);
