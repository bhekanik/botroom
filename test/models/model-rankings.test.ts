import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ModelRankings, AA_URL } from '../../server/models/model-rankings.ts';
import { ProviderKeys } from '../../server/vault/provider-keys.ts';

const AA = JSON.parse(
  readFileSync(new URL('../fixtures/artificial-analysis-models.json', import.meta.url), 'utf8'),
);
const AA_KEY = 'aa_test_key_0123456789abcdef';

test('an Artificial Analysis key is checked before it is saved, never echoed, and removable', async () => {
  const db = new DatabaseSync(':memory:');
  const paths: string[] = [];
  const fetch = (async (url: string, init: { headers?: Record<string, string> } = {}) => {
    paths.push(new URL(url).pathname);
    if (init.headers!['x-api-key'] !== AA_KEY) return new Response('{}', { status: 401 });
    return Response.json(AA);
  }) as unknown as typeof globalThis.fetch;
  const keys = new ProviderKeys(db, 'test-secret-that-is-long-enough-1234');
  const rankings = new ModelRankings({
    db,
    keys,
    fetch,
    now: () => Date.UTC(2026, 10, 5, 12),
    mode: () => 'measured',
  });
  await assert.rejects(rankings.addKey('short'), /doesn’t look like/);
  await assert.rejects(
    rankings.addKey('wrong_key_0123456789abcdef'),
    (error: Error) => /didn’t accept/.test(error.message) && !error.message.includes('wrong_key'),
  );
  assert.equal(keys.status('owner', 'artificialanalysis').connected, false);
  assert.equal(paths[0], new URL(AA_URL).pathname);
  const status = await rankings.addKey(AA_KEY);
  assert.deepEqual(
    [status.key.connected, status.key.last4, JSON.stringify(status).includes(AA_KEY)],
    [true, 'cdef', false],
  );
  assert.equal(rankings.removeKey().key.connected, false);
  db.close();
});
