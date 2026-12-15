import test from 'node:test';
import assert from 'node:assert/strict';
import { KeyedLock } from '../../server/store/keyed-lock.ts';

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('work under one key runs one at a time, in order; other keys overlap', async () => {
  const lock = new KeyedLock(),
    log: string[] = [];
  const job = (key: string, name: string, steps = 3) =>
    lock.run(key, async () => {
      for (let i = 0; i < steps; i++) {
        log.push(`${name}${i}`);
        await tick();
      }
      return name;
    });
  const results = await Promise.all([job('pair', 'a'), job('pair', 'b'), job('other', 'c')]);
  assert.deepEqual(results, ['a', 'b', 'c']);
  assert.ok(log.indexOf('a2') < log.indexOf('b0'), 'b waits for a to finish');
  assert.ok(log.indexOf('c0') < log.indexOf('a2'), 'a different key does not wait');
});

test('a failure releases the key for the next caller', async () => {
  const lock = new KeyedLock();
  const failing = lock.run('k', async () => {
    await tick();
    throw new Error('boom');
  });
  const next = lock.run('k', async () => 'ran');
  await assert.rejects(failing, /boom/);
  assert.equal(await next, 'ran');
});
