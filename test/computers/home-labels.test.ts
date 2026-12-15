import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ComputerHomeLabels } from '../../server/computers/home-labels.ts';

test('a home label only rises, resets only on a confirmed clear of that home, and reads untrusted private when unknown or unreadable', () => {
  const db = new DatabaseSync(':memory:');
  const store = new ComputerHomeLabels(db);
  store.join('one', { integrity: 'untrusted', confidentiality: 'secret' });
  assert.deepEqual(store.join('one', { integrity: 'trusted', confidentiality: 'public' }), {
    integrity: 'untrusted',
    confidentiality: 'secret',
  });
  store.join('two', { integrity: 'untrusted', confidentiality: 'secret' });
  store.cleared(['one']);
  assert.deepEqual(store.read('one'), { integrity: 'trusted', confidentiality: 'public' });
  assert.equal(store.read('two').confidentiality, 'secret');
  db.prepare('INSERT INTO computer_home_labels VALUES (?,?,?)').run('odd', 'bogus', 'bogus');
  assert.deepEqual(store.read('odd'), { integrity: 'untrusted', confidentiality: 'private' });
  assert.deepEqual(store.read('missing'), { integrity: 'untrusted', confidentiality: 'private' });
});
