import test from 'node:test';
import assert from 'node:assert/strict';
import { attachFakeGoogle } from '../../evals/replay/reference-task-fixtures.ts';
import { runTools } from '../support/run-tools-fixture.ts';

for (const [code, failure] of [
  ['rate_limited', 'googleapi: Error 429: Too Many Requests, rateLimitExceeded'],
  ['provider_down', 'googleapi: Error 503: Backend Error, backendError'],
] as const) {
  test(`calendar_read offers a retry without asking for another connection on ${code}`, async (t) => {
    const { parsed } = await runTools(
      t,
      [['calendar_read', { from: '2030-01-01', to: '2030-01-02' }]],
      {
        onRuntime: ({ runtime }) => {
          attachFakeGoogle(runtime, failure);
        },
      },
    );
    const result = parsed[0];
    assert.ok(result && typeof result === 'object' && 'code' in result && 'fix' in result);
    assert.equal(result.code, code);
    assert.match(String(result.fix), /try again later/i);
    assert.equal('orConnect' in result, false);
  });
}
