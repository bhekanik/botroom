import { createGrantTables } from '../../server/policy/grant-tables.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { Vault } from '../../server/vault/vault.ts';
import { sweepTrustRetention } from '../../server/trust/trust-retention.ts';
import { initializeActionLog } from '../../server/computers/action-log.ts';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 11, 3, 0);
const CUTOFF = NOW - 90 * DAY;

test('in each trust table, rows older than 90 days go, a row at the cutoff or newer stays, and a second run deletes nothing', (t) => {
  const store = new Store(':memory:'),
    db = store.db;
  createGrantTables(db);
  new Vault(db, 'test-secret-that-is-long-enough-1234');
  initializeActionLog(db);
  t.after(() => store.close());
  const add = {
    capability_usage: (at: number) =>
      db
        .prepare(
          "INSERT INTO capability_usage(capabilityId,jobId,host,method,bytes,decision,createdAt) VALUES ('cap_1',?,'example.com','GET',1,'allowed',?)",
        )
        .run(`job-${at}`, at),
    egress_audit: (at: number) =>
      db
        .prepare(
          "INSERT INTO egress_audit(createdAt,botId,host,decision,reason) VALUES (?,'bot1','example.com','blocked','refused')",
        )
        .run(at),
    vault_audit: (at: number) =>
      db
        .prepare(
          "INSERT INTO vault_audit(created,account,event,name) VALUES (?,'owner','used','mail')",
        )
        .run(at),
    computer_action_log: (at: number) =>
      db
        .prepare(
          "INSERT INTO computer_action_log(createdAt,jobId,computerId,profile,actor,op,decision,revision) VALUES (?,'job1','c1','general','bot','click','allowed',0)",
        )
        .run(at),
  };
  const column = {
    capability_usage: 'createdAt',
    egress_audit: 'createdAt',
    vault_audit: 'created',
    computer_action_log: 'createdAt',
  };
  const times = (table: keyof typeof add) =>
    db
      .prepare(`SELECT ${column[table]} AS at FROM ${table} ORDER BY at`)
      .all()
      .map((row) => row.at);
  for (const table of Object.keys(add) as (keyof typeof add)[])
    for (const at of [CUTOFF - 200 * DAY, CUTOFF - 1, CUTOFF, CUTOFF + 1, NOW]) add[table](at);
  assert.deepEqual(sweepTrustRetention(db, { now: NOW }), {
    capability_usage: 2,
    egress_audit: 2,
    vault_audit: 2,
    computer_action_log: 2,
    more: false,
  });
  for (const table of Object.keys(add) as (keyof typeof add)[])
    assert.deepEqual(times(table), [CUTOFF, CUTOFF + 1, NOW], table);
  assert.deepEqual(sweepTrustRetention(db, { now: NOW }), {
    capability_usage: 0,
    egress_audit: 0,
    vault_audit: 0,
    computer_action_log: 0,
    more: false,
  });
});
