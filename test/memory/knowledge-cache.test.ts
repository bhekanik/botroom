import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, unlinkSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store/store.ts';
import { Knowledge } from '../../server/memory/knowledge.ts';
import type { TestContext } from 'node:test';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-p4-'));
  const store = new Store(join(dir, 'app.sqlite'));
  const bot = store.createBot({
    name: 'A',
    instructions: 'A',
    provider: 'fixture',
    model: 'fixture',
  });
  store.addChat('1.0', bot.id, 'Chat');
  const k = new Knowledge(store, join(dir, 'knowledge'));
  t.after(() => {
    if (store.db.isOpen) store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { bot, k, folder: join(dir, 'knowledge') };
}
const note = (title: string, extra = {}) => ({ title, body: `Body of ${title}`, ...extra });

test('a note file edited or deleted outside Botroom is seen on the next read (P4)', (t) => {
  const { k, bot, folder } = fixture(t);
  const n = k.save(bot.id, { note: note('Fact') });
  const path = join(folder, `${n.id}.md`);
  const text = readFileSync(path, 'utf8');
  writeFileSync(path + '.tmp', text.replaceAll('Body of Fact', 'Body edited outside'));
  renameSync(path + '.tmp', path);
  assert.equal(k.records().find((x) => x.id === n.id)!.body, 'Body edited outside');
  unlinkSync(path);
  assert.deepEqual(k.records(), [], 'a deleted file disappears');
});

test('two accounts reading one bot in turn each see only their own scope; the cache never holds a filtered view (P4)', (t) => {
  const { k, bot } = fixture(t);
  k.save(bot.id, { note: note('For A only', { tags: ['only-a'] }) });
  k.save(bot.id, { note: note('For B only', { tags: ['only-b'] }) });
  k.save(bot.id, { note: note('For everyone', { tags: ['only-a', 'only-b'] }) });
  k.permits = (n, scope) => n.tags.includes(`only-${scope.account}`);
  const titles = (account: string) =>
    k
      .search(bot.id, '', { scope: { account } })
      .map((v) => v.title)
      .sort();
  assert.deepEqual(titles('a'), ['For A only', 'For everyone']);
  assert.deepEqual(titles('b'), ['For B only', 'For everyone']);
  assert.deepEqual(titles('a'), ['For A only', 'For everyone']);
  assert.deepEqual(titles('c'), []);
  assert.deepEqual(k.export(bot.id, { account: 'a' }).notes.length, 2);
  assert.equal(k.export(bot.id, { account: 'b' }).notes.length, 2);
  delete k.permits;
  assert.deepEqual(k.search(bot.id, '', { scope: { account: 'a' } }), []);
  assert.equal(k.search(bot.id, '').length, 3);
});
