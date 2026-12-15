import test from 'node:test';
import assert from 'node:assert/strict';
import { safeExcerpt } from '../../server/models/utility-model.ts';

test('an excerpt with a recognizable credential is withheld from a background model', () => {
  assert.equal(safeExcerpt('Please use password: SENTINEL'), null);
  assert.equal(safeExcerpt('-----BEGIN PRIVATE KEY-----'), null);
  assert.equal(safeExcerpt('Bearer abcdefghijklmnopqrstuvwxyz'), null);
  assert.equal(safeExcerpt('sk-proj-abcdefghijklmnop'), null);
  assert.equal(safeExcerpt('Plan my vegetable garden'), 'Plan my vegetable garden');
});
