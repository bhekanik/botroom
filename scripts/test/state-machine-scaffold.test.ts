import assert from 'node:assert/strict';
import test from 'node:test';
import { commentLines } from '../check-comments.ts';
import { planMachine } from '../state-machines/new.ts';

test('the machine scaffold emits comment-free TypeScript and places its test with the owner domain', () => {
  for (const [owner, lifetime, expectedTest] of [
    [
      'server/work/schedules/owner.ts',
      'durable-application',
      'test/work/schedules/example-machine.test.ts',
    ],
    ['workers/journal.ts', 'durable-worker', 'test/workers/example-machine.test.ts'],
    ['web/src/voice/owner.ts', 'local-resource', 'web/test/voice/example-machine.test.ts'],
  ]) {
    const plan = planMachine(process.cwd(), { domain: 'sample', name: 'example', owner, lifetime });
    assert.equal(plan.files.at(-1)?.path, expectedTest);
    for (const file of plan.files) {
      assert.match(file.path, /\.ts$/);
      assert.equal(commentLines(file.path, file.content), 0, file.path);
    }
    assert.equal(commentLines('registry.ts', plan.registration), 0);
  }
});
