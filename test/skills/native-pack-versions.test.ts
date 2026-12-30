import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { NATIVE_PACK } from '../../server/skills/index.ts';

const PINNED: Record<string, string> = {
  'botroom@1.0.0': 'ca876fbcffc381a4',
  'write-clearly@1.0.1': 'e5b6e90c11601d59',
  'evidence-research@1.12.0': 'cdbfd87e28ae2d7b',
  'capture-knowledge@1.0.2': 'f48713b1bec423ee',
  'useful-docs@1.0.0': '65932a9ec6c9a11e',
  'diagnose-verify@1.0.0': 'c91190a2150ad3fb',
  'bounded-consolidation@1.0.0': 'e580bdbcc0193d08',
  'job-search@1.2.0': '7aa17aba57998a8c',
  'health-coaching@1.1.0': '649b26b85dcb3039',
  'coding-delegation@1.0.0': 'fbc63a6c3d8d7b8d',
  'routine-scripts@1.1.0': 'c5dd3fa95a193fbb',
  'bookings@1.0.0': 'e53573b26e8e955f',
};

test('a bundled skill whose content changes carries a new version', () => {
  const actual = Object.fromEntries(
    NATIVE_PACK.map((item) => [
      `${item.id}@${item.version}`,
      createHash('sha256').update(JSON.stringify(item)).digest('hex').slice(0, 16),
    ]),
  );
  assert.deepEqual(
    actual,
    PINNED,
    'A skill changed without a version bump: raise its version in NATIVE_PACK and pin the new id@version here.',
  );
});
