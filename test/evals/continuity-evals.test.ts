import test from 'node:test';
import assert from 'node:assert/strict';
import { runContinuityEvals } from '../../evals/continuity.ts';

test(
  'continuity evals: correction, three compactions, constraints, degraded summary, citation',
  { timeout: 60_000 },
  async () => {
    const report = await runContinuityEvals();
    assert.ok(report.ok, JSON.stringify(report.checks.filter((c) => !c.ok)));
    assert.equal(report.checks.length, 6);
  },
);
