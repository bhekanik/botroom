import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const script = resolve(import.meta.dirname, '../../scripts/admin/grant-worker-capabilities.mjs');

test('a stale grant is removed without the worker offering anything, and the change is one activity line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-grants-'));
  const db = new DatabaseSync(join(dir, 'app.sqlite'));
  db.exec(
    'CREATE TABLE execution_workers (id TEXT, name TEXT, capabilities TEXT, inventory TEXT, revoked INTEGER); CREATE TABLE activity (chatId TEXT, kind TEXT, text TEXT, created TEXT)',
  );
  db.prepare('INSERT INTO execution_workers VALUES (?,?,?,?,0)').run(
    '3b1177d2-f53a-4c48-8801-5b209801beb3',
    'BuildHost',
    JSON.stringify(['workspace:buildhost-workspace', 'file:read', 'computer:host']),
    JSON.stringify({ capabilities: ['workspace:buildhost-workspace', 'file:read'] }),
  );
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [script, '--data-dir', dir, '--worker', 'BuildHost', ...args], {
      encoding: 'utf8',
    });
  const removed = run('--remove', 'computer:host', '--yes');
  assert.equal(removed.status, 0, removed.stderr);
  assert.deepEqual(
    JSON.parse(
      (db.prepare('SELECT capabilities FROM execution_workers').get() as { capabilities: string })
        .capabilities,
    ),
    ['workspace:buildhost-workspace', 'file:read'],
  );
  assert.deepEqual(
    db
      .prepare('SELECT text FROM activity')
      .all()
      .map((row) => row.text),
    ['Worker BuildHost lost computer:host by owner repair.'],
  );
  assert.match(run('--add', 'computer:host', '--yes').stderr, /does not offer: computer:host/);
});
