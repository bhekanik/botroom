import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ApplicationReceipts } from '../../server/application/receipts.ts';
import { OperationIdentityConflict } from '../../server/access/index.ts';
import type { TestContext } from 'node:test';

type ClaimInput = Parameters<ApplicationReceipts['claim']>[0];

function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let clock = 1000;
  const receipts = new ApplicationReceipts(db, { now: () => ++clock });
  const claim = (extra: Partial<ClaimInput> = {}) => {
    const operationId = randomUUID();
    const input: ClaimInput = {
      account: 'alice',
      operationId,
      operation: 'run.stop',
      targetId: 'run-1',
      payloadHash: 'a'.repeat(64),
      pending: { status: 'cancellation_requested' },
      ...extra,
    };
    return { operationId, input, ...receipts.claim(input) };
  };
  return { db, receipts, claim };
}

test('a claim binds the identity once and replays the first receipt for the same input', (t) => {
  const { receipts, claim } = fixture(t);
  const first = claim();
  assert.equal(first.created, true);
  assert.equal(first.receipt.status, 'pending');
  const again = receipts.claim(first.input);
  assert.equal(again.created, false);
  assert.deepEqual(again.receipt, first.receipt);
  for (const change of [
    { payloadHash: 'b'.repeat(64) },
    { targetId: 'run-2' },
    { operation: 'approval.decide' },
  ] satisfies Partial<ClaimInput>[]) {
    assert.throws(() => receipts.claim({ ...first.input, ...change }), OperationIdentityConflict);
  }
  assert.equal(receipts.find('bob', first.operationId), null, 'another account cannot see it');
});

test('a pending receipt completes once; an unknown one can later succeed but never becomes a proven failure unasked', (t) => {
  const { receipts, claim } = fixture(t);
  for (const status of ['succeeded', 'failed', 'unknown'] as const) {
    const { operationId } = claim();
    assert.equal(receipts.complete('alice', operationId, status, { status }).status, status);
    assert.deepEqual(JSON.parse(receipts.find('alice', operationId)!.result), { status });
  }
  const { operationId } = claim();
  assert.equal(receipts.complete('alice', operationId, 'pending', {}).status, 'pending');
  receipts.complete('alice', operationId, 'unknown', { status: 'unknown' });
  assert.equal(receipts.complete('alice', operationId, 'failed', { error: 'x' }).status, 'unknown');
  assert.equal(
    receipts.complete('alice', operationId, 'succeeded', { status: 'checked' }).status,
    'succeeded',
  );
});

test('a receipt completed inside a rolled-back transaction leaves the claim pending', (t) => {
  const { receipts, claim } = fixture(t);
  const { operationId, input } = claim();
  assert.throws(
    () =>
      receipts.transaction(() => {
        receipts.complete('alice', operationId, 'succeeded', {});
        throw new Error('effect failed');
      }),
    /effect failed/,
  );
  assert.equal(receipts.find('alice', operationId)!.status, 'pending');
  assert.equal(receipts.claim(input).created, false);
});

test('a late completion cannot overwrite a finished receipt, so a succeeded effect never reads as unknown again', (t) => {
  const { receipts, claim } = fixture(t);
  for (const first of ['succeeded', 'failed'] as const) {
    const { operationId } = claim();
    receipts.complete('alice', operationId, first, { status: first });
    const stored = receipts.find('alice', operationId);
    for (const late of ['succeeded', 'failed', 'unknown', 'pending'] as const) {
      const result = receipts.complete('alice', operationId, late, { status: late });
      assert.deepEqual(result, stored, `${first} then ${late} returns the stored receipt`);
      assert.deepEqual(
        receipts.find('alice', operationId),
        stored,
        `${first} then ${late} changes nothing`,
      );
    }
  }
});
