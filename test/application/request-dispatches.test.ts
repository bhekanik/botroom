import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  RequestDispatches,
  RequestOutcomeUnknown,
} from '../../server/application/request-dispatches.ts';

const identity = {
  taskId: 42,
  kind: 'pi.generation',
  phase: 'request',
  version: 1,
  attempt: 1,
  cutoff: 17,
  compacted: null,
  provider: 'synthetic',
  model: 'fixture',
};
type Row = { runId: string; requestKey: string; uncertainAt: number | null };
const rows = (db: DatabaseSync) =>
  (
    db
      .prepare(
        'SELECT runId,requestKey,uncertainAt FROM operation_request_dispatches ORDER BY rowid',
      )
      .all() as Row[]
  ).map((r) => ({ ...r }));
const tick = () => {
  const t = Date.now();
  while (Date.now() === t);
};

test('an uncertain request stays uncertain with its first time, and nothing here clears it', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const guard = new RequestDispatches(db, (id: string) => id === 'run');
    guard.claim(['run'], identity);
    assert.throws(() => guard.claim(['run'], identity), RequestOutcomeUnknown);
    const first = rows(db)[0]!.uncertainAt;
    const mapped = new RequestDispatches(db, () => true);
    mapped.claim(['clear'], { ...identity, taskId: 43 });
    assert.throws(
      () => mapped.claim(['new', 'clear'], { ...identity, taskId: 43 }),
      RequestOutcomeUnknown,
    );
    assert.deepEqual(
      rows(db).map((r) => [r.runId, r.uncertainAt !== null]),
      [
        ['run', true],
        ['clear', true],
      ],
      'a repeat in one run refuses the whole claim and records nothing for the new run',
    );
    assert.notEqual(first, null);
    tick();
    assert.throws(() => guard.claim(['run'], identity), RequestOutcomeUnknown);
    assert.equal(rows(db)[0]!.uncertainAt, first);
    guard.withdraw(['run'], identity);
    assert.equal(guard.hasUncertainty('run'), true);
  } finally {
    db.close();
  }
});

test('a request that never left is withdrawn alone, and the run can send it again', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const guard = new RequestDispatches(db, () => true);
    guard.claim(['run', 'other'], { ...identity, taskId: 41 });
    guard.claim(['run'], identity);
    guard.withdraw(['run'], identity);
    assert.deepEqual(
      rows(db).map((r) => [r.runId, JSON.parse(r.requestKey)[2]]),
      [
        ['run', '41'],
        ['other', '41'],
      ],
    );
    guard.claim(['run'], identity);
    assert.equal(guard.hasUncertainty('run'), false);
  } finally {
    db.close();
  }
});

test('a person request retries freely inside one process and is a repeat only across a restart', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const person = (id: string) => id === 'chat-run';
    const first = new RequestDispatches(db, () => false, person);
    first.claim(['chat-run'], identity);
    first.claim(['chat-run'], { ...identity, attempt: 2 });
    assert.equal(rows(db).length, 2);
    assert.equal(first.hasUncertainty('chat-run'), false);
    db.prepare('UPDATE operation_request_dispatches SET createdAt=1').run();
    const restarted = new RequestDispatches(db, () => false, person);
    assert.throws(() => restarted.claim(['chat-run'], identity), RequestOutcomeUnknown);
    assert.deepEqual(
      rows(db).map((r) => r.uncertainAt !== null),
      [true, false],
    );
    assert.throws(
      () => restarted.claim(['chat-run'], { ...identity, attempt: 3 }),
      RequestOutcomeUnknown,
    );
    assert.equal(rows(db).length, 2);
  } finally {
    db.close();
  }
});
