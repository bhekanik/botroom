import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { unneededQuestions } from '../../server/conversation/question-metrics.ts';

const NOW = Date.UTC(2026, 10, 25, 12);
const DAY = 24 * 60 * 60 * 1000;

function seed() {
  const store = new Store(':memory:');
  const { db } = store;
  db.exec(`CREATE TABLE conversation_requests (id TEXT PRIMARY KEY, chatId TEXT, account TEXT, status TEXT, created INTEGER);
    CREATE TABLE intent_questions (id TEXT PRIMARY KEY, chatId TEXT, created INTEGER);
    CREATE TABLE question_feedback (requestId TEXT, account TEXT, chatId TEXT, runId TEXT, sourceEntryId TEXT, created INTEGER, PRIMARY KEY(requestId,account))`);
  const bot = store.createBot({
    name: 'Ada',
    instructions: 'Help',
    provider: 'fake',
    model: 'fake',
  });
  const other = store.createBot({
    name: 'Bo',
    instructions: 'Help',
    provider: 'fake',
    model: 'fake',
  });
  const chat = store.addChat('chat-a', bot.id, 'Chat');
  const otherChat = store.addChat('chat-b', other.id, 'Other chat');
  const ask = (
    id: string,
    chatId: string,
    status: string,
    created = NOW - DAY,
    account = 'owner',
  ) =>
    db
      .prepare('INSERT INTO conversation_requests VALUES (?,?,?,?,?)')
      .run(id, chatId, account, status, created);
  const mark = (requestId: string, chatId: string, account = 'owner') =>
    db
      .prepare('INSERT INTO question_feedback VALUES (?,?,?,?,?,?)')
      .run(requestId, account, chatId, 'r', null, NOW);
  return { db, bot, other, chat, otherChat, ask, mark };
}

test('the number counts marks against questions asked, from both kinds of question', () => {
  const h = seed();
  h.ask('a', h.chat.id, 'pending');
  h.ask('b', h.chat.id, 'answered');
  h.ask('c', h.chat.id, 'not_asked');
  h.ask('d', h.chat.id, 'draft');
  h.db.prepare('INSERT INTO intent_questions VALUES (?,?,?)').run('i', h.chat.id, NOW - DAY);
  h.mark('conversation-a', h.chat.id);
  h.mark('intent-i', h.chat.id);
  const result = unneededQuestions(h.db, { account: 'owner', now: NOW });
  assert.deepEqual([result.asked, result.unneeded, result.rate], [3, 2, 2 / 3]);
});

test('another person’s mark, an old question and a hidden bot do not count; no questions gives no rate', () => {
  const h = seed();
  h.ask('a', h.chat.id, 'pending');
  h.ask('old', h.chat.id, 'pending', NOW - 31 * DAY);
  h.ask('hidden', h.otherChat.id, 'pending');
  h.mark('conversation-a', h.chat.id, 'naledi');
  h.mark('conversation-hidden', h.otherChat.id);
  const result = unneededQuestions(h.db, {
    account: 'owner',
    now: NOW,
    canSeeBot: (botId) => botId === h.bot.id,
  });
  assert.deepEqual([result.asked, result.unneeded], [1, 0]);
  const empty = unneededQuestions(h.db, { account: 'nobody', now: NOW });
  assert.deepEqual([empty.asked, empty.unneeded, empty.rate], [0, 0, null]);
});
