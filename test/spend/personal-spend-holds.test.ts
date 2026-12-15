import assert from 'node:assert/strict';
import test from 'node:test';
import { Voice } from '../../server/voice/voice.ts';
import { storage } from '../support/paid-spend-fixture.ts';
import type { SpendHoldHandle } from '../../server/spend/index.ts';

const ok = () => Promise.resolve(new Response('{}'));
const dispatch = (hold: SpendHoldHandle) => hold.fetch(ok)('https://provider.test/');

test('a hold frees its money for new paid work exactly once, for the person and the payer, whether it is released, dispatched or settled first', async (t) => {
  const s = storage(t);
  const voice = new Voice({ ...s });
  s.budgets.setOverall('owner', 0.012);
  s.budgets.setOverall('member', 0.012);
  const reserve = (micros: number) => voice.reserve('member', micros, { holder: 'owner' });
  const room = (micros: number) => {
    for (const account of ['owner', 'member']) {
      if (micros) voice.reserve(account, micros).release();
      assert.throws(() => voice.reserve(account, micros + 1), /overall monthly limit/, account);
    }
  };
  const released = reserve(5000);
  const sent = reserve(7000);
  room(0);
  released.release();
  released.release();
  voice.holds.release(released.id);
  released.finish({ complete: true, record: () => true });
  room(5000);
  assert.throws(() => dispatch(released), /already dispatched/);
  await dispatch(sent);
  sent.release();
  room(5000);
  assert.throws(() => dispatch(sent), /already dispatched/);
  const other = reserve(1000);
  sent.finish({ complete: true, record: () => true });
  sent.finish({ complete: true, record: () => true });
  room(11_000);
  other.release();
  room(12_000);
  assert.deepEqual(voice.holds.unknown('member'), []);
});
