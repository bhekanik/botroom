import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { notifyAdmission } from '../../server/conversation/turn/native-admission.ts';
import type {
  AdmissionNotification,
  NativeAdmission,
} from '../../server/conversation/turn/native-admission.ts';

type RunAdmission = Extract<NativeAdmission, { kind: 'run' }>;

test('native admission rejects an accidental promise before commit; native rows and synchronous binding roll back', () => {
  const db = new DatabaseSync(':memory:');
  const admission: RunAdmission = {
    kind: 'run',
    inputKind: 'botroom.input',
    originalRequestId: 'original',
    chatId: '2.0',
    requestId: 'original',
    runId: 'run',
    rootRunId: 'run',
    deadline: 100,
    requester: 'fixture-owner',
  };
  try {
    db.exec('CREATE TABLE native(id TEXT PRIMARY KEY); CREATE TABLE binding(id TEXT PRIMARY KEY)');
    const attempt = (callback: AdmissionNotification) => {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('INSERT INTO native VALUES (?)').run(admission.runId);
        notifyAdmission(callback, admission);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    };
    assert.throws(
      () =>
        attempt((value: NativeAdmission) => {
          db.prepare('INSERT INTO binding VALUES (?)').run((value as RunAdmission).runId);
          return Promise.resolve();
        }),
      /synchronous/,
    );
    assert.equal(db.prepare('SELECT count(*) n FROM native').get()!.n, 0);
    assert.equal(db.prepare('SELECT count(*) n FROM binding').get()!.n, 0);
    attempt((value: NativeAdmission) => {
      assert.ok(Object.isFrozen(value));
      db.prepare('INSERT INTO binding VALUES (?)').run((value as RunAdmission).runId);
    });
    assert.equal(db.prepare('SELECT count(*) n FROM native').get()!.n, 1);
    assert.equal(db.prepare('SELECT count(*) n FROM binding').get()!.n, 1);
  } finally {
    db.close();
  }
});
