import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import type { TestContext } from 'node:test';

function fixture(t: TestContext) {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const create = (name: string) =>
    store.createBot({ name, instructions: 'Do useful work.', provider: 'test', model: 'test' });
  return { store, create };
}
test('delegation preserves ownership and prevents recursive bot loops', (t) => {
  const { store, create } = fixture(t);
  const a = create('A');
  const b = create('B');
  store.addChat('root', a.id, 'Task');
  store.addChat('child', b.id, 'Subtask', 'root');
  assert.equal(store.chat('child').rootId, 'root');
  assert.deepEqual(store.chat('child').lineage, [a.id]);
  assert.throws(() => store.addChat('loop', a.id, 'Loop', 'child'), /cycle/);
});
