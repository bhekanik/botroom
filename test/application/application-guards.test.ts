import test from 'node:test';
import assert from 'node:assert/strict';
import { createGuards } from '../../server/application/application-guards.ts';
import { Policy, validateRule } from '../../server/policy/policy.ts';
import { Store } from '../../server/store/store.ts';
import { fake } from '../support/fake.ts';
import type { GuardPrivacy } from '../../server/application/application-guards.ts';

test('a person’s own decision is never subject to a policy rule, and no rule can name it', (t) => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const policy = new Policy(store);
  policy.save({
    rule: { scope: 'global', action: 'preference', decision: 'deny' },
    expectedRevision: policy.revision,
  });
  const { effect } = createGuards({ runtime: { policy, store }, privacy: fake<GuardPrivacy>({}) });
  assert.doesNotThrow(() => effect('human_decision', undefined, ['owner']));
  assert.throws(
    () => validateRule({ scope: 'global', action: 'human_decision', decision: 'deny' }),
    /known scope, action/,
  );
});
