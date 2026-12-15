import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createPages, GRANT_MS } from '../../server/pages/pages.ts';
import type { TestContext } from 'node:test';

function world(
  t: TestContext,
  { active = (): boolean => true }: { active?: (account: string) => boolean } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-page-life-')),
    db = new DatabaseSync(':memory:');
  const clock = { now: Date.UTC(2026, 10, 12, 9) };
  const pages = createPages({
    db,
    directory: join(dir, 'pages'),
    now: () => clock.now,
    appOrigin: 'http://127.0.0.1',
    pagesHost: 'pages.test',
    accountActive: (account) => active(account),
  });
  t.after(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });
  const publish = (extra: Partial<Parameters<typeof pages.publish>[0]> = {}) =>
    pages.publish({
      account: 'owner',
      botId: 'bot',
      chatId: 'chat',
      marked: false,
      title: 'Page',
      html: '<p>hi</p>',
      ...extra,
    });
  return { dir, db, clock, pages, publish };
}

test('a grant has its own lifetime, and every use asks the page and the account again', async (t) => {
  let active = true;
  const w = world(t, { active: () => active });
  const page = await w.publish();

  w.pages.setVisibility('owner', page.id, 'household');
  const handoff = w.pages.mintHandoff('member', page.id);
  const cookie = w.pages.redeemHandoff(handoff, page.id);
  assert.equal(w.pages.redeemHandoff(handoff, page.id), null, 'a handoff opens the host once');
  const row = () => w.pages.row(page.id)!;
  assert.equal(w.pages.cookieAccount(cookie, row()), 'member');

  active = false;
  assert.equal(w.pages.cookieAccount(cookie, row()), null);
  active = true;
  assert.equal(w.pages.cookieAccount(cookie, row()), 'member');

  const content = w.pages.mintContent(row(), 1, 'member');
  assert.ok(w.pages.contentGrant(content));
  w.pages.setVisibility('owner', page.id, 'owner');
  assert.equal(w.pages.cookieAccount(cookie, row()), null);
  assert.equal(w.pages.contentGrant(content), null);

  const own = w.pages.mintContent(row(), 1, 'owner');
  assert.ok(w.pages.contentGrant(own));
  w.clock.now += GRANT_MS.content + 1;
  assert.equal(w.pages.contentGrant(own), null);
  const again = w.pages.mintContent(row(), 1, 'owner');
  await w.pages.delete('owner', page.id);
  assert.equal(w.pages.contentGrant(again), null);
});
