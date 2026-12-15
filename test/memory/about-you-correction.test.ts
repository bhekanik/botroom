import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AboutYou } from '../../server/memory/about-you.ts';
import { fake } from '../support/fake.ts';
import type { Store } from '../../server/store/index.ts';

function unit() {
  let clock = 1_000;
  const db = new DatabaseSync(':memory:');
  const about = new AboutYou(fake<Store>({ db }), { now: () => ++clock });
  return { about, db };
}
const said = {
  origin: 'chat',
  botId: 'bot-1',
  chatId: 'chat-1',
  entryId: 'entry-7',
  quote: "I'm vegetarian",
};
const dump = (db: DatabaseSync) =>
  JSON.stringify(
    ['about_you', 'about_you_history', 'about_you_actions', 'about_you_blocked'].map((table) =>
      db.prepare(`SELECT * FROM ${table}`).all(),
    ),
  );

test('editing the words supersedes: the old wording is kept as history, and a bot cannot bring it back', () => {
  const { about } = unit();
  const saved = about.remember('owner', { text: 'Vegetarian', category: 'food', ...said });
  const edited = about.update('owner', {
    id: saved.id,
    expectedRevision: saved.revision,
    text: 'Pescatarian',
  });
  assert.deepEqual(
    edited.earlier.map((e) => e.text),
    ['Vegetarian'],
  );
  assert.equal(edited.quote, null, 'the quote supported the old wording, not the new one');
  assert.throws(
    () => about.remember('owner', { text: 'vegetarian', category: 'food', ...said }),
    /Only the person can add it again/,
  );
  assert.deepEqual(
    about.view('owner').entries.map((e) => e.text),
    ['Pescatarian'],
  );
});

test('forget removes the words, the quote and every earlier wording, and keeps only the ids a citation needs', () => {
  const { about, db } = unit();
  const saved = about.remember('owner', { text: 'Vegetarian', category: 'food', ...said });
  const edited = about.update('owner', {
    id: saved.id,
    expectedRevision: saved.revision,
    text: 'Pescatarian',
  });
  about.add('owner', { text: 'Likes tea', actionId: 'add-12345678' });
  const forgotten = about.forget('owner', { id: saved.id, expectedRevision: edited.revision });
  assert.equal(forgotten.forgotten, true);
  assert.equal(forgotten.text, '');
  assert.equal(forgotten.quote, null);
  assert.deepEqual(forgotten.earlier, []);
  assert.equal(forgotten.botId, 'bot-1');
  const everything = dump(db);
  for (const gone of ['Vegetarian', 'Pescatarian', "I'm vegetarian"])
    assert.doesNotMatch(everything, new RegExp(gone, 'i'));
  assert.match(everything, /Likes tea/, 'other entries are untouched');
  assert.doesNotMatch(about.promptBlock('owner'), /egetarian|escatarian/);
});

test('a replayed event cannot bring back a forgotten fact, under any known wording', () => {
  const { about } = unit();
  const saved = about.remember('owner', { text: 'Vegetarian', category: 'food', ...said });
  const edited = about.update('owner', {
    id: saved.id,
    expectedRevision: saved.revision,
    text: 'Pescatarian',
  });
  about.forget('owner', { id: saved.id, expectedRevision: edited.revision });
  for (const text of ['Vegetarian', '  Pescatarian  '])
    assert.throws(
      () => about.remember('owner', { text, category: 'food', ...said }),
      /Only the person can add it again/,
    );
  assert.deepEqual(about.view('owner').entries, []);
  const restore = about.restore('owner', { id: saved.id, expectedRevision: edited.revision + 1 });
  assert.equal(restore.forgotten, true, 'there is nothing left to restore');
  assert.equal(about.view('owner').entries.length, 0);
  const again = about.add('owner', { text: 'Vegetarian', category: 'food' });
  assert.equal(again.text, 'Vegetarian', 'the person can say it again themselves');
});

test('a forgotten fact stays forgotten for the account that forgot it only', () => {
  const { about } = unit();
  const saved = about.remember('owner', { text: 'Vegetarian', category: 'food', ...said });
  about.forget('owner', { id: saved.id, expectedRevision: saved.revision });
  const other = about.remember('account:b', { text: 'Vegetarian', category: 'food', ...said });
  assert.equal(other.text, 'Vegetarian');
  assert.throws(
    () => about.forget('account:b', { id: saved.id, expectedRevision: 1 }),
    /isn’t in About you/,
  );
});

test('a removed entry can still be forgotten', () => {
  const { about } = unit();
  const saved = about.add('owner', { text: 'Runs on Saturdays' });
  const removed = about.remove('owner', { id: saved.id, expectedRevision: saved.revision });
  const forgotten = about.forget('owner', { id: saved.id, expectedRevision: removed.revision });
  assert.equal(forgotten.forgotten, true);
  assert.equal(forgotten.text, '');
});
