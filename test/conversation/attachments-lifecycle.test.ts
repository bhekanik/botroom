import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Attachments } from '../../server/conversation/attachments.ts';
import type { TestContext } from 'node:test';
import type { Store } from '../../server/store/index.ts';

async function rig(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-attachments-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files = new Attachments(
    { db: new DatabaseSync(':memory:'), chat: (() => {}) as unknown as Store['chat'] },
    dir,
  );
  await files.open();
  const bytes = Buffer.from('hello');
  const seed = async (state: string | null) => {
    const id = randomUUID();
    if (state === null) return id;
    await files.upload({
      chatId: 'c',
      accountId: 'a',
      id,
      name: 'a.txt',
      mime: 'text/plain',
      bytes,
    });
    if (state !== 'ready')
      files.db.prepare('UPDATE attachments SET status=? WHERE id=?').run(state, id);
    if (state === 'deleted') await files.remove('c', id);
    return id;
  };
  const status = (id: string) =>
    files.db.prepare('SELECT status FROM attachments WHERE id=?').get(id)?.status ?? null;
  const link = (id: string) =>
    files.admit({ id: `run-${id}`, chatId: 'c', requestId: `req-${id}` }, 'text', [id], {
      provider: 'p',
      model: 'm',
    });
  return { files, dir, bytes, seed, status, link };
}

test('open() sweeps bytes left behind a tombstone and stray files with no row, and keeps a retained file', async (t) => {
  const r = await rig(t),
    kept = await r.seed('ready'),
    tomb = await r.seed('deleted'),
    stray = randomUUID();
  await writeFile(join(r.dir, tomb), 'left behind by a crash between the tombstone and the unlink');
  await writeFile(join(r.dir, stray), 'temporary remnant');
  await r.files.open();
  assert.deepEqual((await readdir(r.dir)).sort(), [kept]);
});
