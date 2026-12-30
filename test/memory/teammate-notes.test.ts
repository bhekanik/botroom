import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Knowledge, teammatesHolding } from '../../server/memory/index.ts';
import { Store } from '../../server/store/index.ts';
import type { TestContext } from 'node:test';

const CHAT = '123.0';

function household(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'teammate-notes-'));
  const store = new Store(join(dir, 'app.sqlite'));
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const bot = (name: string) =>
    store.createBot({ name, instructions: name, provider: 'fixture', model: 'fixture' });
  const butler = bot('Butler'),
    money = bot('Money'),
    garden = bot('Garden');
  store.addChat(CHAT, butler.id, 'Desk');
  const knowledge = new Knowledge(store, join(dir, 'knowledge'));
  const hidden = new Set<string>();
  knowledge.permits = (note) => !hidden.has(note.id);
  const save = (botId: string, title: string, body: string, sensitivity = 'ordinary') =>
    knowledge.save(botId, { note: { title, body, sensitivity } });
  const ask = (query: string, teammates = [butler, money, garden]) =>
    teammatesHolding(knowledge, butler.id, query, { chatId: CHAT, teammates });
  return { butler, money, garden, hidden, save, ask };
}

const CAR = 'The car is a Meridian 3, registration ZZ21 KLM, on a loan until 2028.';

test('a search names the teammate whose notes hold the fact, without the note itself', (t) => {
  const w = household(t);
  w.save(w.money.id, 'Household commitments', CAR);
  w.save(w.garden.id, 'Spring plan', 'Sow peas in March.');
  const found = w.ask('my car make model registration');
  assert.deepEqual(found, [{ bot: 'Money', matchingNotes: 1 }]);
  assert.doesNotMatch(JSON.stringify(found), /Meridian|ZZ21|commitments/);
});

test('nobody is named when the bot already holds the better note, or only one word matches', (t) => {
  const w = household(t);
  w.save(w.money.id, 'Loans', 'The car loan ends in 2028 and the house is on a fixed rate.');
  assert.deepEqual(w.ask('passport renewal car appointment'), [], 'one shared word is noise');
  w.save(w.butler.id, 'Car loan', 'Car loan: the car loan ends in 2028.');
  assert.deepEqual(w.ask('car loan'), []);
  assert.deepEqual(w.ask('what is my'), [], 'a query of filler words names nobody');
});

test('a bot outside the chat, a note the chat may not see and a sensitive note are never hinted at', (t) => {
  const w = household(t);
  const note = w.save(w.money.id, 'Household commitments', CAR);
  assert.deepEqual(w.ask('car registration', [w.butler, w.garden]), []);
  w.hidden.add(note.id);
  assert.deepEqual(w.ask('car registration'), []);
  w.save(w.garden.id, 'Van', 'The car registration for the van is private.', 'sensitive');
  assert.deepEqual(w.ask('car registration'), []);
});
