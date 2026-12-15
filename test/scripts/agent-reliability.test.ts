import assert from 'node:assert/strict';
import test from 'node:test';
import { agentReliabilityProblems } from '../../scripts/check-agent-reliability.ts';

test('agent reliability invariants hold on the current repository', () => {
  assert.deepEqual(agentReliabilityProblems(), []);
});
