import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { WorkItems } from '../../server/work/work-items.ts';

function setupDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE bots (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE chats (id TEXT PRIMARY KEY, botId TEXT NOT NULL, account TEXT NOT NULL);
  `);
  db.prepare('INSERT INTO bots(id, name) VALUES (?, ?)').run('bot-pa', 'PA');
  db.prepare('INSERT INTO bots(id, name) VALUES (?, ?)').run('bot-butler', 'ButlerBot');
  db.prepare('INSERT INTO bots(id, name) VALUES (?, ?)').run('bot-acct', 'AccountantBot');
  db.prepare('INSERT INTO chats(id, botId, account) VALUES (?, ?, ?)').run(
    'chat-pa',
    'bot-pa',
    'owner',
  );
  db.prepare('INSERT INTO chats(id, botId, account) VALUES (?, ?, ?)').run(
    'chat-butler',
    'bot-butler',
    'owner',
  );
  db.prepare('INSERT INTO chats(id, botId, account) VALUES (?, ?, ?)').run(
    'chat-acct',
    'bot-acct',
    'owner',
  );
  db.prepare('INSERT INTO chats(id, botId, account) VALUES (?, ?, ?)').run(
    'chat-other',
    'bot-butler',
    'other-member',
  );
  return db;
}

test('WorkItems.teamCatalog returns sibling bots open work for the same account only', () => {
  const db = setupDb();
  const scopeOf = (chatId: string, account: string) => {
    const row = db
      .prepare('SELECT botId, account FROM chats WHERE id=? AND account=?')
      .get(chatId, account) as { botId: string; account: string } | undefined;
    return row ?? null;
  };
  const work = new WorkItems(
    { db },
    { scopeOf, assertCurrent: () => {}, now: () => Date.UTC(2026, 11, 18, 14, 0, 0) },
  );

  work.open('chat-pa', 'owner', {
    title: 'PA own item',
    doneWhen: 'Done',
  });
  work.open('chat-butler', 'owner', {
    title: 'Kindle payment failed',
    doneWhen: 'Card updated',
    waitingOn: 'Owner to update card before Monday',
    priority: 2,
  });
  const closed = work.open('chat-acct', 'owner', {
    title: 'Already completed filing',
    doneWhen: 'Filed',
  });
  work.close('chat-acct', 'owner', {
    id: closed.item.id,
    expectedRevision: closed.item.revision,
    status: 'done',
    evidence: 'Filing receipt confirmed',
  });
  work.open('chat-acct', 'owner', {
    title: 'W-8BEN renewal due 31 Dec',
    doneWhen: 'Form renewed',
    waitingOn: 'Owner renewal confirmation',
    priority: 1,
  });
  work.open('chat-other', 'other-member', {
    title: 'Other account private item',
    doneWhen: 'Private',
  });

  const team = work.teamCatalog('chat-pa', 'owner');
  assert.equal(team.length, 2);
  assert.equal(team[0]!.botName, 'ButlerBot');
  assert.equal(team[0]!.title, 'Kindle payment failed');
  assert.equal(team[0]!.waitingOn, 'Owner to update card before Monday');
  assert.equal(team[0]!.updated, '2026-12-18');
  assert.equal(team[1]!.botName, 'AccountantBot');
  assert.equal(team[1]!.title, 'W-8BEN renewal due 31 Dec');
  assert.equal(
    team.some((item) => item.title === 'PA own item'),
    false,
  );
  assert.equal(
    team.some((item) => item.title === 'Already completed filing'),
    false,
  );
  assert.equal(
    team.some((item) => item.title === 'Other account private item'),
    false,
  );
});
