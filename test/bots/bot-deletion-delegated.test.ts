import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { household, B } from '../support/delegation-fixture.ts';
import type { StoredChatRow } from '../../server/store/index.ts';

type Household = Awaited<ReturnType<typeof household>>;

test('deleting a bot removes the delegated chat of its conversation, that chat’s transcript and the teammate run, and keeps the other bot', async (t) => {
  const h = await household(t);
  const lead = h.runtime.createBot({ name: 'Lead', provider: 'openai', model: 'gpt-6-sol' });
  const pa = h.runtime.createBot({ name: 'PA', provider: 'openai', model: 'gpt-6-astra' });
  const chat = await h.runtime.createChat(lead.id);
  h.script.current = (call) =>
    call.step === 0 && /^ask/.test(call.input)
      ? { tool: ['message_bot', { bot: 'PA', message: 'Plan' }] }
      : undefined;
  assert.equal((await h.send('owner', chat.id, 'ask PA')).status, 'done');
  const [child] = h.runtime.store.chats().filter((c) => c.parentId === chat.id) as [StoredChatRow];
  assert.equal(child.botId, pa.id);
  const pi = new DatabaseSync(join(h.dir, 'pi.sqlite'), { readOnly: true });
  t.after(() => pi.close());
  const entries = (id: string) =>
    (
      pi.prepare('SELECT COUNT(*) AS n FROM entries WHERE conversation_id = ?').get(id) as {
        n: number;
      }
    ).n;
  assert.ok(entries(child.id) > 0, 'the delegated chat has a transcript');
  await h.runtime.deleteBot({
    botId: lead.id,
    confirmName: 'Lead',
    account: h.runtime.privacy.botOwner(lead.id),
  });
  assert.equal(
    h.runtime.store.chats().some((c) => c.id === chat.id || c.id === child.id),
    false,
    'neither chat is left',
  );
  assert.equal(entries(child.id), 0, 'its transcript is gone');
  assert.equal(
    (h.runtime.store.db.prepare('SELECT COUNT(*) AS n FROM delegated_runs').get() as { n: number })
      .n,
    0,
    'the teammate run it started is gone',
  );
  assert.equal(
    (
      h.runtime.store.db.prepare('SELECT COUNT(*) AS n FROM runs WHERE chatId=?').get(child.id) as {
        n: number;
      }
    ).n,
    0,
  );
  assert.ok(h.runtime.store.bot(pa.id), 'the other bot stays');
});

test('deleting a bot keeps what another bot made in the delegated chat', async (t) => {
  const h = await household(t);
  const lead = h.runtime.createBot({ name: 'Lead', provider: 'openai', model: 'gpt-6-sol' });
  const pa = h.runtime.createBot({ name: 'PA', provider: 'openai', model: 'gpt-6-astra' });
  const chat = await h.runtime.createChat(lead.id);
  h.script.current = (call) =>
    call.step === 0 && /^ask/.test(call.input)
      ? { tool: ['message_bot', { bot: 'PA', message: 'Plan' }] }
      : undefined;
  assert.equal((await h.send('owner', chat.id, 'ask PA')).status, 'done');
  const [child] = h.runtime.store.chats().filter((c) => c.parentId === chat.id) as [StoredChatRow];
  const db = h.runtime.store.db;
  const page = db.prepare(
    "INSERT INTO pages(id,botId,account,chatId,title,currentVersion,keep,created,updated) VALUES (?,?,'owner',?,?,1,1,1,1)",
  );
  page.run('pa-page', pa.id, child.id, 'Kept by PA');
  page.run('lead-page', lead.id, chat.id, 'Made by Lead');
  await h.runtime.deleteBot({
    botId: lead.id,
    confirmName: 'Lead',
    account: h.runtime.privacy.botOwner(lead.id),
  });
  const left = db
    .prepare('SELECT id FROM pages WHERE id IN (?,?)')
    .all('pa-page', 'lead-page')
    .map((row) => (row as { id: string }).id);
  assert.deepEqual(left, ['pa-page']);
});

const delegatedRows = (h: Household) =>
  h.runtime.store.db
    .prepare('SELECT parentChatId, childChatId FROM delegated_runs')
    .all()
    .map((row) => ({ ...row }));
async function delegate(h: Household) {
  const lead = h.runtime.createBot({ name: 'Lead', provider: 'openai', model: 'gpt-6-sol' });
  const pa = h.runtime.createBot({ name: 'PA', provider: 'openai', model: 'gpt-6-astra' });
  const chat = await h.runtime.createChat(lead.id);
  h.script.current = (call) =>
    call.step === 0 && /^ask/.test(call.input)
      ? { tool: ['message_bot', { bot: 'PA', message: 'Plan' }] }
      : undefined;
  assert.equal((await h.send('owner', chat.id, 'ask PA')).status, 'done');
  const [child] = h.runtime.store.chats().filter((c) => c.parentId === chat.id) as [StoredChatRow];
  assert.deepEqual(
    delegatedRows(h),
    [{ parentChatId: chat.id, childChatId: child.id }],
    'the delegation is recorded',
  );
  return { lead, pa, chat, child };
}

test('deleting the teammate removes the runs it was asked for, whose chat went with it, the chats under that one at any depth, and keeps the asking bot’s conversation', async (t) => {
  const h = await household(t);
  const { pa, chat, child } = await delegate(h);
  const theirs = h.runtime.createBot(
    { name: 'Theirs', provider: 'openai', model: 'gpt-6-astra' },
    B,
  );
  const deeper = await h.runtime.createChat(theirs.id, 'Deeper', child.id, B);
  const third = h.runtime.createBot({ name: 'Third', provider: 'openai', model: 'gpt-6-astra' }, B);
  const deepest = await h.runtime.createChat(third.id, 'Deepest', deeper.id, B);
  await h.runtime.deleteBot({
    botId: pa.id,
    confirmName: 'PA',
    account: h.runtime.privacy.botOwner(pa.id),
  });
  assert.ok(
    h.runtime.store.chats().some((c) => c.id === chat.id),
    'the asking conversation stays',
  );
  assert.deepEqual(
    h.runtime.store
      .chats()
      .map((c) => c.id)
      .filter((id) => [child.id, deeper.id, deepest.id].includes(id)),
    [],
  );
  assert.ok(h.runtime.store.bot(theirs.id), 'the other account’s bot stays');
  assert.deepEqual(delegatedRows(h), []);
});
