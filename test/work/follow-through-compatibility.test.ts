import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { FollowThroughs } from '../../server/work/follow-through.ts';

const entry = (sourceRunId: string, chatId = 'chat') => ({
  sourceRunId,
  chatId,
  rootRunId: 'root',
  account: 'owner',
  scope: 'private-scope',
  stopEpoch: 2,
});
const previousRecord = (db: DatabaseSync, sourceRunId: string) =>
  db
    .prepare("INSERT OR IGNORE INTO run_follow_through VALUES (?,?,?,?,?,?,'pending',?)")
    .run(sourceRunId, 'chat', 'root', 'owner', 'private-scope', 2, Date.now());

test('metadata failure rolls back both a new obligation and observation promotion without aborting the caller transaction', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const current = new FollowThroughs(db);
  current.observe(entry('observed'));
  db.exec(
    "CREATE TRIGGER refuse_metadata BEFORE INSERT ON run_follow_through_meta BEGIN SELECT RAISE(ABORT,'metadata failed'); END",
  );
  db.exec('BEGIN IMMEDIATE');
  assert.throws(
    () => current.record({ ...entry('new'), reason: 'missing_outcome' }),
    /metadata failed/,
  );
  assert.equal(current.snapshot('new'), undefined);
  assert.throws(
    () => current.record({ ...entry('observed'), reason: 'continue' }),
    /metadata failed/,
  );
  assert.equal(current.snapshot('observed')?.status, 'observing');
  assert.equal(current.snapshot('observed')?.reason, 'missing_outcome');
  assert.equal(db.isTransaction, true);
  previousRecord(db, 'caller-still-works');
  db.exec('COMMIT');
  assert.deepEqual(
    current.pending().map((row) => row.sourceRunId),
    ['caller-still-works'],
  );
});

test('successors retain the first private admission because later audience scope cannot renew automatic authority', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE runs (id TEXT PRIMARY KEY,chatId TEXT,rootRunId TEXT,status TEXT)');
  db.exec(
    "INSERT INTO runs VALUES ('root','chat','root','completed'),('successor','chat','root','running'),('old','chat','old','failed')",
  );
  let scope = 'private-scope';
  const current = new FollowThroughs(db, (admission) => admission.scope === scope);
  current.observe(entry('root'));
  current.inherit('successor');
  assert.equal(current.original('successor')?.sourceRunId, 'root');
  assert.equal(current.snapshot('successor')?.scope, 'private-scope');
  scope = 'shared-then-private-again';
  assert.throws(() => current.inherit('successor'), /stopped|access changed/);
  assert.equal(current.snapshot('successor')?.scope, 'private-scope');
  assert.equal(
    current.original('old'),
    null,
    'old requests are not backfilled from current access',
  );
});

test('a simple later brief cannot erase unfinished substantial work and old-table deletion removes its private criteria', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE runs (id TEXT PRIMARY KEY,chatId TEXT,rootRunId TEXT,status TEXT)');
  db.exec("INSERT INTO runs VALUES ('root','chat','root','running')");
  const current = new FollowThroughs(db, () => true);
  current.observe(entry('root'));
  current.saveCompletionBrief('root', 0, {
    classification: 'standard',
    successCriteria: ['Return the checked total.'],
  });
  current.saveCompletionBrief('root', 1, {
    classification: 'simple',
    successCriteria: ['Answer the side question.'],
  });
  assert.equal(current.completionExpected('root'), true);
  assert.equal(current.pending().length, 0, 'a prepared obligation is not an owed continuation');
  assert.throws(
    () =>
      current.saveCompletionBrief('root', 0, {
        classification: 'simple',
        successCriteria: ['Replace the old brief.'],
      }),
    /cannot change on replay/,
  );
  db.prepare('DELETE FROM run_follow_through WHERE chatId=?').run('chat');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM run_completion_briefs').get()!.n, 0);
});

test('boot settles terminal observations because simple answers must not keep task capabilities alive', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE runs (id TEXT PRIMARY KEY,chatId TEXT,rootRunId TEXT,status TEXT)');
  db.exec(
    "INSERT INTO runs VALUES ('completed','chat','completed','completed'),('running','chat','running','running'),('pending','chat','pending','slice_ended')",
  );
  const current = new FollowThroughs(db);
  current.observe({ ...entry('completed'), rootRunId: 'completed' });
  current.observe({ ...entry('running'), rootRunId: 'running' });
  current.record({ ...entry('pending'), rootRunId: 'pending' });
  current.settleTerminalObservations();
  assert.equal(current.snapshot('completed')?.status, 'settled');
  assert.equal(current.snapshot('running')?.status, 'observing');
  assert.equal(current.snapshot('pending')?.status, 'pending', 'owed work remains durable');
});

test('generic slice promotion preserves admission and cannot revive consumed, revoked or legacy work', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE runs (id TEXT PRIMARY KEY,chatId TEXT,rootRunId TEXT,status TEXT,deadline INTEGER,created INTEGER DEFAULT 0,requestId TEXT);
    CREATE TABLE run_slice_tools (runId TEXT);
    CREATE TABLE run_outcomes (runId TEXT,outcome TEXT,wakeAt INTEGER,workItemId TEXT);
    CREATE TABLE conversation_requests (runId TEXT,status TEXT);
    CREATE TABLE native_continuations (rootRunId TEXT,status TEXT);
    CREATE TABLE action_continuations (rootRunId TEXT,status TEXT);
    CREATE TABLE delegated_runs (rootRunId TEXT,mode TEXT,status TEXT,requestId TEXT);
    CREATE TABLE delivery_receipts (source TEXT,sourceId TEXT);
    CREATE TABLE helper_runs (id TEXT,parentRunId TEXT,rootRunId TEXT,status TEXT,mode TEXT);
    CREATE TABLE descendant_work_holds (kind TEXT,id TEXT,generation INTEGER,priorStatus TEXT,released INTEGER);
    INSERT INTO runs (id,chatId,rootRunId,status,deadline) VALUES ('root','chat','root','interrupted',0),('legacy','chat','legacy','interrupted',0)`);
  let scope = 'private-scope';
  let epoch = 2;
  const current = new FollowThroughs(
    db,
    (admission) => admission.scope === scope && admission.stopEpoch === epoch,
  );
  current.observe(entry('root'));
  db.exec(
    "UPDATE run_follow_through SET status='work_held' WHERE sourceRunId='root'; INSERT INTO descendant_work_holds VALUES ('follow','root',0,'observing',NULL)",
  );
  let retained = 0;
  current.afterWrite = () => {
    retained++;
  };
  current.settleTerminalObservations();
  const original = current.original('root');
  assert.equal(current.recordSlice('root', 'restart'), true);
  assert.equal(retained, 1, 'the existing descendant hold hook sees the promotion');
  assert.equal(current.pending().length, 0, 'late generic promotion stays held');
  assert.equal(
    db.prepare("SELECT generation FROM descendant_work_holds WHERE id='root'").get()!.generation,
    0,
  );
  assert.equal(
    db.prepare("SELECT priorStatus FROM descendant_work_holds WHERE id='root'").get()!.priorStatus,
    'pending',
  );
  assert.equal(current.snapshot('root')?.reason, 'continue', 'the rollback runner accepts the row');
  assert.equal(current.sliceCause('root'), 'restart');
  assert.deepEqual(
    { ...current.original('root') },
    {
      ...original,
      reason: 'continue',
      status: 'work_held',
    },
  );
  assert.equal(current.recordSlice('root', 'deadline'), true);
  assert.equal(current.sliceCause('root'), 'restart', 'replay cannot replace the recorded cause');
  db.exec(
    "UPDATE descendant_work_holds SET released=1 WHERE id='root'; UPDATE run_follow_through SET status='pending' WHERE sourceRunId='root'",
  );
  current.close('root', 'started');
  assert.equal(
    current.recordSlice('root', 'restart'),
    false,
    'a consumed obligation stays consumed',
  );
  const blocked: string[] = [];
  current.onBlocked = (sourceRunId) => {
    blocked.push(sourceRunId);
  };
  assert.equal(
    current.recordSlice('legacy', 'restart'),
    false,
    'legacy admission is never backfilled',
  );
  assert.deepEqual(
    blocked,
    ['legacy'],
    'missing original admission requests a visible blocked notice',
  );
  for (const status of ['cancelled', 'superseded', 'stalled', 'failed']) {
    db.prepare('UPDATE run_follow_through SET status=? WHERE sourceRunId=?').run(status, 'root');
    assert.equal(current.recordSlice('root', 'restart'), false);
  }
  db.prepare("UPDATE run_follow_through SET status='pending' WHERE sourceRunId='root'").run();
  db.prepare("UPDATE runs SET status='cancelled' WHERE id='root'").run();
  assert.equal(
    current.recordSlice('root', 'restart'),
    false,
    'cancelled source work cannot resume',
  );
  db.prepare("UPDATE runs SET status='interrupted' WHERE id='root'").run();
  epoch++;
  assert.equal(current.recordSlice('root', 'restart'), false);
  epoch--;
  scope = 'shared-then-private-again';
  assert.equal(current.recordSlice('root', 'restart'), false);
  db.prepare("DELETE FROM run_follow_through WHERE sourceRunId='root'").run();
  assert.equal(current.sliceCause('root'), undefined);
  previousRecord(db, 'rollback-writer');
  assert.equal(new FollowThroughs(db).pending().at(-1)?.reason, 'continue');
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
});
