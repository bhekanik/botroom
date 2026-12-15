import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store/store.ts';
import { Groups } from '../../server/groups/groups.ts';
import { createGroupRunner } from '../../server/groups/group-runner.ts';
import { fake } from '../support/fake.ts';
import type { SQLInputValue } from 'node:sqlite';
import type { TestContext } from 'node:test';
import type { GroupRunnerOptions } from '../../server/groups/index.ts';

function fixture(t: TestContext) {
  const store = new Store(':memory:');
  const groups = new Groups(store);
  groups.create({
    id: 'g1',
    name: 'Weekend',
    actor: 'owner',
    people: ['account:other'],
    bots: ['chef'],
    persistent: true,
    actionId: randomUUID(),
  });
  t.after(() => store.db.close());
  const request = (author = 'owner') =>
    groups.addRequest({
      groupId: 'g1',
      author,
      body: 'Hello.',
      addressed: ['chef'],
      requestId: randomUUID(),
    }).message;
  const row = (id: SQLInputValue) => ({
    ...store.db.prepare('SELECT status, error FROM group_queue WHERE id=?').get(id),
  });
  let next = 1000;
  const queueIn = (status: string) =>
    store.db
      .prepare(
        "INSERT INTO group_queue (groupId,botId,messageId,account,status,created) VALUES ('g1','chef',?,'owner',?,1)",
      )
      .run(next++, status).lastInsertRowid;
  return { store, groups, row, queueIn, request };
}

test('cancelling queued requests leaves one being delivered alone, and a restart requeues it', (t) => {
  const f = fixture(t);
  const waiting = f.queueIn('queued'),
    running = f.queueIn('delivering');
  f.groups.cancelQueued('g1');
  assert.equal(f.row(waiting).status, 'cancelled');
  assert.equal(f.row(running).status, 'delivering');
  const again = new Groups(f.store);
  assert.equal(
    again.nextQueued('g1', 'chef')?.id,
    running,
    'the delivery that was in flight is retried',
  );
  assert.equal(f.row(running).status, 'queued');
});

test('the runner cancels a request whose sender left before it started, and starts one from a member who is still here', async (t) => {
  const f = fixture(t);
  const submitted: unknown[] = [];
  const runner = createGroupRunner(
    fake<GroupRunnerOptions>({
      store: f.store,
      groups: f.groups,
      monitor: async () => ({ entries: [] }),
      requesters: {},
      privacy: {},
      submit: async (...args) => {
        submitted.push(args);
      },
      publish: () => {},
      names: () => [
        { key: 'owner', name: 'BK' },
        { key: 'account:other', name: 'Naledi' },
      ],
    }),
  );
  t.after(() => runner.close());
  f.groups.setBackingChat('g1', 'chef', 'backing');
  const leaver = f.request('account:other');
  f.groups.removeMember('g1', 'account:other');
  const leaverId = (
    f.store.db.prepare('SELECT id FROM group_queue WHERE messageId=?').get(leaver.id) as {
      id: number;
    }
  ).id;
  const stays = f.request('owner');
  const staysId = (
    f.store.db.prepare('SELECT id FROM group_queue WHERE messageId=?').get(stays.id) as {
      id: number;
    }
  ).id;
  await runner.drain('g1');
  await runner.drain('g1');
  assert.deepEqual(f.row(leaverId), { status: 'cancelled', error: 'left the group' });
  assert.equal(f.row(staysId).status, 'delivered');
  assert.equal(submitted.length, 1);
});
