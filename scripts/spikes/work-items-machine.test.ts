import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decideWorkItem,
  mapWorkItemActions,
  restoreWorkItem,
  workItemMachineDescriptor,
  workOutcomeRefusal,
} from '../../server/work/work-items.machine.ts';

const row = { status: 'open', revision: 4, nextActionAt: 5_000, closed: null };

test('the canonical codec rejects unsupported versions and corrupt data instead of opening fresh work', () => {
  assert.equal(restoreWorkItem(row).value, 'open');
  for (const version of [0, 2, '1', null])
    assert.throws(() => restoreWorkItem(row, version), { code: 'work_item_recovery' });
  for (const invalid of [
    null,
    {},
    { ...row, status: 'absent' },
    { ...row, status: 'lost' },
    { ...row, revision: 0 },
    { ...row, revision: 4.5 },
    { ...row, nextActionAt: -1 },
    { ...row, nextActionAt: '5000' },
    { ...row, status: 'done' },
    { ...row, closed: 1_000 },
  ])
    assert.throws(() => restoreWorkItem(invalid), { code: 'work_item_recovery' });
  assert.throws(
    () =>
      decideWorkItem(null, {
        type: 'close',
        expectedRevision: 4,
        status: 'done',
        hasEvidence: true,
      }),
    { code: 'work_item_recovery' },
  );
});

test('same-state events declare applied, including an update that needs no new revision', () => {
  const unchanged = decideWorkItem(row, {
    type: 'update',
    expectedRevision: 4,
    status: 'open',
    nextActionAt: 5_000,
    changed: false,
    hasNextAction: false,
    hasWaitingOn: false,
  });
  assert.deepEqual(unchanged, {
    disposition: 'applied',
    status: 'open',
    revision: 4,
    nextActionAt: 5_000,
    effects: [],
  });
  const updated = decideWorkItem(row, {
    type: 'update',
    expectedRevision: 4,
    status: 'open',
    nextActionAt: 7_000,
    changed: true,
    hasNextAction: false,
    hasWaitingOn: false,
  });
  assert.deepEqual(updated, {
    disposition: 'applied',
    status: 'open',
    revision: 5,
    nextActionAt: 7_000,
    effects: [],
  });
  const outcome = decideWorkItem(row, {
    type: 'outcome',
    outcome: 'continue',
    nextActionAt: 5_000,
    facts: { hasNextAction: true, hasWaitingOn: false, hasWakeAt: false, hasEvidence: false },
  });
  assert.equal(outcome.disposition, 'applied');
  if (outcome.disposition === 'applied') assert.equal(outcome.revision, 5);
});

test('deadline observations declare their ignore policy and retain the durable identity', () => {
  assert.deepEqual(decideWorkItem(row, { type: 'clearDue', dueAt: 4_000, now: 6_000 }), {
    disposition: 'ignored',
    reason: 'stale_deadline',
  });
  assert.deepEqual(decideWorkItem(row, { type: 'clearDue', dueAt: 5_000, now: 4_000 }), {
    disposition: 'ignored',
    reason: 'stale_deadline',
  });
  assert.deepEqual(
    decideWorkItem(
      { ...row, status: 'cancelled', closed: 1_000 },
      { type: 'deferWake', dueAt: 5_000, nextAt: 8_000, now: 6_000 },
    ),
    { disposition: 'ignored', reason: 'stale_deadline' },
  );
  assert.deepEqual(decideWorkItem(row, { type: 'clearDue', dueAt: 5_000, now: 6_000 }), {
    disposition: 'applied',
    status: 'open',
    revision: 4,
    nextActionAt: null,
    effects: [],
  });
});

test('only named supported action descriptions reach the owner', () => {
  assert.deepEqual(mapWorkItemActions([{ type: 'applied' }, { type: 'itemClosed' }]), {
    disposition: 'applied',
    effects: [{ type: 'item.closed' }],
  });
  for (const actions of [
    [],
    [{ type: 'xstate.spawnChild' }],
    [{ type: 'xstate.sendTo' }],
    [{ type: 'applied', params: {} }],
    [{ type: 'refused', params: { reason: 'unknown' } }],
    [{ type: 'applied' }, { type: 'applied' }],
    [{ type: 'refused', params: { reason: 'closed' } }, { type: 'itemClosed' }],
  ])
    assert.throws(() => mapWorkItemActions(actions));
  const closed = decideWorkItem(row, {
    type: 'close',
    expectedRevision: 4,
    status: 'done',
    hasEvidence: true,
  });
  assert.equal(closed.disposition, 'applied');
  assert.doesNotThrow(() => JSON.stringify(closed));
  assert.doesNotMatch(JSON.stringify(closed), /exec|actor|_nodes/);
});

test('the descriptor imports without an instance and unknown events refuse explicitly', () => {
  assert.equal(workItemMachineDescriptor.owner, 'server/work/work-items.ts#WorkItems');
  assert.equal(workItemMachineDescriptor.modelVersion, 1);
  assert.equal(workItemMachineDescriptor.lifetime, 'durable-application');
  // @ts-expect-error An unknown event is rejected by the typed boundary and the runtime model.
  assert.deepEqual(decideWorkItem(row, { type: 'reopen' }), {
    disposition: 'refused',
    reason: 'unsupported_event',
  });
});

test('updates require the effective waiting or blocked facts without treating a deadline as a blocked reason', () => {
  const update = {
    type: 'update',
    expectedRevision: 4,
    status: 'waiting',
    nextActionAt: null,
    changed: true,
    hasNextAction: false,
    hasWaitingOn: false,
  } as const;
  assert.deepEqual(decideWorkItem(row, update), { disposition: 'refused', reason: 'waiting_data' });
  assert.deepEqual(decideWorkItem(row, { ...update, status: 'blocked', nextActionAt: 8_000 }), {
    disposition: 'refused',
    reason: 'blocked_data',
  });
  assert.equal(decideWorkItem(row, { ...update, nextActionAt: 8_000 }).disposition, 'applied');
  for (const status of ['waiting', 'blocked'] as const) {
    assert.equal(
      decideWorkItem(row, { ...update, status, hasNextAction: true }).disposition,
      'applied',
    );
    assert.equal(
      decideWorkItem(row, { ...update, status, hasWaitingOn: true }).disposition,
      'applied',
    );
  }
});

test('preliminary update admission permits repair after consuming the only deadline and retains terminal and revision priority', () => {
  const consumed = { ...row, status: 'waiting', nextActionAt: null };
  assert.deepEqual(decideWorkItem(consumed, { type: 'checkUpdate', expectedRevision: 4 }), {
    disposition: 'applied',
    status: 'waiting',
    revision: 4,
    nextActionAt: null,
    effects: [],
  });
  const repair = {
    type: 'update',
    expectedRevision: 4,
    status: 'waiting',
    nextActionAt: null,
    changed: true,
    hasNextAction: true,
    hasWaitingOn: false,
  } as const;
  assert.deepEqual(decideWorkItem(consumed, repair), {
    disposition: 'applied',
    status: 'waiting',
    revision: 5,
    nextActionAt: null,
    effects: [],
  });
  assert.deepEqual(
    decideWorkItem(consumed, { ...repair, expectedRevision: 3, hasNextAction: false }),
    { disposition: 'refused', reason: 'revision' },
  );
  assert.deepEqual(
    decideWorkItem(
      { ...consumed, status: 'done', closed: 1_000 },
      { type: 'checkUpdate', expectedRevision: 4 },
    ),
    { disposition: 'refused', reason: 'closed' },
  );
});

test('close names its evidence precondition while stale and terminal refusals retain their priority', () => {
  const close = { type: 'close', expectedRevision: 4, status: 'done', hasEvidence: false } as const;
  assert.deepEqual(decideWorkItem(row, close), {
    disposition: 'refused',
    reason: 'close_evidence',
  });
  assert.deepEqual(decideWorkItem(row, { ...close, expectedRevision: 3 }), {
    disposition: 'refused',
    reason: 'revision',
  });
  assert.deepEqual(decideWorkItem({ ...row, status: 'cancelled', closed: 1_000 }, close), {
    disposition: 'refused',
    reason: 'closed',
  });
  assert.equal(decideWorkItem(row, { ...close, hasEvidence: true }).disposition, 'applied');
});

test('outcome admission requires supplied facts even when the item has an inherited deadline', () => {
  const empty = { hasNextAction: false, hasWaitingOn: false, hasWakeAt: false, hasEvidence: false };
  const requirements = [
    ['wait', 'outcome_wait'],
    ['continue', 'outcome_continue'],
    ['done', 'outcome_done'],
    ['blocked', 'outcome_blocked'],
    ['ask', 'outcome_ask'],
  ] as const;
  for (const [outcome, reason] of requirements) {
    assert.equal(workOutcomeRefusal(outcome, empty), reason);
    assert.deepEqual(
      decideWorkItem(row, {
        type: 'outcome',
        outcome,
        nextActionAt: row.nextActionAt,
        facts: empty,
      }),
      { disposition: 'refused', reason },
    );
  }
  assert.equal(workOutcomeRefusal('wait', { ...empty, hasWakeAt: true }), null);
  assert.equal(workOutcomeRefusal('wait', { ...empty, hasWaitingOn: true }), null);
  assert.equal(workOutcomeRefusal('continue', { ...empty, hasNextAction: true }), null);
  assert.equal(workOutcomeRefusal('done', { ...empty, hasEvidence: true }), null);
  assert.equal(workOutcomeRefusal('blocked', { ...empty, hasWaitingOn: true }), null);
  assert.equal(workOutcomeRefusal('blocked', { ...empty, hasNextAction: true }), null);
  assert.equal(workOutcomeRefusal('ask', { ...empty, hasWaitingOn: true }), null);
  // @ts-expect-error The runtime also refuses missing required facts from an untyped caller.
  assert.deepEqual(decideWorkItem(row, { type: 'outcome', outcome: 'wait', nextActionAt: 5_000 }), {
    disposition: 'refused',
    reason: 'outcome_wait',
  });
});
