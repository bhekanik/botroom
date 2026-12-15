import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  createHeartbeatApplications,
  type HeartbeatAdapterDeps,
} from '../../server/application/heartbeats.ts';
import { HeartbeatStore } from '../../server/work/index.ts';
import { fake } from '../support/fake.ts';

const sleep = { kind: 'daily', start: '22:00', end: '07:00', label: 'Sleep' };
const morning = { ...sleep, label: 'Before breakfast' };

function setup(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec("CREATE TABLE bots (id TEXT PRIMARY KEY); INSERT INTO bots VALUES ('bot')");
  const heartbeats = new HeartbeatStore(db);
  const app = createHeartbeatApplications(
    fake<HeartbeatAdapterDeps>({
      runtime: { store: { bots: () => [{ id: 'bot', name: 'PA' }] }, heartbeats },
      assertPrincipal: async () => {},
      privacy: { ownsBot: () => true },
    }),
  );
  const save = (input: unknown) =>
    app.setBotHeartbeatQuietHours(
      { account: 'owner', accountId: 'owner-id', context: 'session' },
      'bot',
      input,
    );
  return { save, heartbeats };
}

test('a second writer cannot replace a list changed since the read, even when only labels changed', async (t) => {
  const { save, heartbeats } = setup(t);
  const first = await save({ quietWindows: [sleep] });
  const expectedQuietWindows = first.heartbeat.quietWindows;
  const saved = await save({ quietWindows: [morning], expectedQuietWindows });
  await assert.rejects(save({ quietWindows: [], expectedQuietWindows }), {
    code: 'idempotency_conflict',
    outcome: 'not_accepted',
    message: /Quiet hours changed/,
  });
  assert.deepEqual(heartbeats.get('bot'), saved.heartbeat);
  const cleared = await save({ quietWindows: [], expectedQuietWindows: [morning] });
  assert.deepEqual(cleared.heartbeat.quietWindows, []);
  await save({ quietWindows: [sleep], expectedQuietWindows: [] });
  await assert.rejects(save({ quietWindows: [], expectedQuietWindows: [] }), {
    code: 'idempotency_conflict',
  });
  assert.deepEqual(heartbeats.get('bot')?.quietWindows, [sleep]);
});

test('invalid windows and expectations never clear saved quiet hours', async (t) => {
  const { save, heartbeats } = setup(t);
  const saved = await save({ quietWindows: [sleep] });
  for (const invalid of [
    null,
    {},
    [null],
    [{ ...sleep, start: '25:00' }],
    [{ ...sleep, start: sleep.end }],
    Array(17).fill(sleep),
  ]) {
    await assert.rejects(save({ quietWindows: [], expectedQuietWindows: invalid }), {
      code: 'invalid_input',
    });
    await assert.rejects(save({ quietWindows: invalid }), { code: 'invalid_input' });
  }
  await assert.rejects(save({ expectedQuietWindows: [sleep] }), { code: 'invalid_input' });
  assert.deepEqual(heartbeats.get('bot'), saved.heartbeat);
});
