import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  RequestDispatches,
  RequestOutcomeUnknown,
} from '../../server/application/request-dispatches.ts';
import type { GenerationRequestIdentity } from '../../server/application/request-dispatches.ts';
import type { ChatOperationReference } from '../../server/application/chat-operation-references.ts';

const identity: GenerationRequestIdentity = {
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

test('v1 request guard blocks the same unknown checkpoint across guard reconstruction', () => {
  const db = new DatabaseSync(':memory:');
  try {
    new RequestDispatches(db, (id) => id === 'mapped').claim(['mapped'], identity);
    const recovered = new RequestDispatches(db, (id) => id === 'mapped');
    recovered.claim(['mapped'], { ...identity, taskId: 43, cutoff: 19 });
    assert.throws(
      () => recovered.claim(['mapped'], { ...identity, attempt: 2 }),
      RequestOutcomeUnknown,
    );
    assert.equal(db.prepare('SELECT count(*) n FROM operation_request_dispatches').get()!.n, 2);
    assert.throws(() => recovered.claim(['mapped'], identity), RequestOutcomeUnknown);
    assert.throws(
      () => recovered.claim(['mapped'], { ...identity, attempt: 3 }),
      RequestOutcomeUnknown,
      'unknown original request cannot authorize an automatic retry',
    );
    assert.equal(db.prepare('SELECT count(*) n FROM operation_request_dispatches').get()!.n, 2);
  } finally {
    db.close();
  }
});

test('legacy requests bypass the v1 guard, and a multi-run collision leaves no partial claim', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const guard = new RequestDispatches(db, (id) => id !== 'legacy');
    guard.claim(['legacy'], identity);
    guard.claim(['legacy'], identity);
    guard.claim(['a'], identity);
    assert.throws(() => guard.claim(['b', 'a'], identity), RequestOutcomeUnknown);
    assert.equal(
      db.prepare('SELECT count(*) n FROM operation_request_dispatches WHERE runId=?').get('b')!.n,
      0,
    );
    guard.claim(['b'], identity);
    assert.equal(db.prepare('SELECT count(*) n FROM operation_request_dispatches').get()!.n, 2);
  } finally {
    db.close();
  }
});

test('a post-compaction request is a new prompt while its own retry stays blocked', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const guard = new RequestDispatches(db, (id) => id === 'mapped');
    guard.claim(['mapped'], identity);
    guard.claim(['mapped'], { ...identity, cutoff: 31, compacted: 9 });
    assert.equal(db.prepare('SELECT count(*) n FROM operation_request_dispatches').get()!.n, 2);
    assert.equal(guard.hasUncertainty('mapped'), false);
    assert.throws(
      () => guard.claim(['mapped'], { ...identity, cutoff: 31, compacted: 9, attempt: 2 }),
      RequestOutcomeUnknown,
    );
    assert.throws(
      () => guard.claim(['mapped'], { ...identity, cutoff: 31, compacted: 9 }),
      RequestOutcomeUnknown,
    );
    assert.equal(guard.hasUncertainty('mapped'), true);
  } finally {
    db.close();
  }
});

test('operation reference and native admission roll back together; an existing joined owner survives a failed binding', async () => {
  const { ChatOperationReferences } =
    await import('../../server/application/chat-operation-references.ts');
  const { OperationIdentityConflict } = await import('../../server/access/index.ts');
  const { randomUUID } = await import('node:crypto');
  const db = new DatabaseSync(':memory:');
  try {
    const references = new ChatOperationReferences(db);
    db.exec('CREATE TABLE native_owners(id TEXT PRIMARY KEY)');
    const record: ChatOperationReference = {
      account: 'fixture-owner',
      operationId: randomUUID(),
      chatId: '2.0',
      payloadHash: 'a'.repeat(64),
      nativeRequestId: randomUUID(),
      ownerKind: 'run',
      ownerId: 'native-one',
      createdAt: Date.now(),
    };
    assert.throws(() => references.bind(record), /commit with native admission/);
    db.exec('BEGIN IMMEDIATE');
    db.prepare('INSERT INTO native_owners VALUES (?)').run(record.ownerId);
    references.bind(record);
    db.exec('ROLLBACK');
    assert.equal(references.find(record.account, record.operationId), null);
    assert.equal(references.hasIdentity(record.account, record.operationId), false);
    assert.equal(db.prepare('SELECT count(*) n FROM native_owners').get()!.n, 0);
    db.exec('BEGIN IMMEDIATE');
    db.prepare('INSERT INTO native_owners VALUES (?)').run(record.ownerId);
    references.bind(record);
    db.exec('COMMIT');
    assert.equal(references.isMappedRun(record.ownerId), true);
    assert.equal(references.find('another-account', record.operationId), null);
    db.exec('BEGIN IMMEDIATE');
    assert.deepEqual(references.bind({ ...record, createdAt: record.createdAt + 100 }), record);
    assert.throws(
      () => references.bind({ ...record, payloadHash: 'b'.repeat(64) }),
      OperationIdentityConflict,
    );
    db.exec('ROLLBACK');
    assert.equal(db.prepare('SELECT count(*) n FROM native_owners').get()!.n, 1);
    assert.equal(
      references.find(record.account, record.operationId)!.payloadHash,
      record.payloadHash,
    );
  } finally {
    db.close();
  }
});
