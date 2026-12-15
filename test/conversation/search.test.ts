import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store/store.ts';
import { Privacy } from '../../server/access/index.ts';
import { Knowledge } from '../../server/memory/knowledge.ts';
import { Compactions } from '../../server/conversation/compaction/compactions.ts';
import { WorkItems } from '../../server/work/work-items.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Constraints } from '../../server/memory/constraints.ts';
import { SkillProposals } from '../../server/skills/skill-proposals.ts';
import { createJournal } from '../../server/conversation/record/journal.ts';
import { createEpisodes } from '../../server/memory/episodes.ts';
import { createDesks } from '../../server/bots/desks.ts';
import { createConversationRecord } from '../../server/conversation/record/conversation-record.ts';
import { createSearch, SearchError } from '../../server/conversation/record/search.ts';
import { parseSearchResults } from '../../contracts/generated/client.generated.mjs';
import { deleteBot } from '../../server/bots/bot-deletion.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { MessageOrigin } from '../../server/bots/index.ts';
import type { UserSkills } from '../../server/skills/index.ts';

function fixture(t: TestContext) {
  const store = new Store(':memory:');
  const privacy = new Privacy(store);
  privacy.migrate();
  const knowledge = new Knowledge(store, mkdtempSync(join(tmpdir(), 'botroom-search-')));
  knowledge.permits = (note, scope) => privacy.notePermitted(note, scope);
  const compactions = new Compactions(store);
  const work = new WorkItems(store, {
    scopeOf: (chatId, account) => ({ botId: store.chat(chatId).botId, account }),
    assertCurrent() {},
  });
  const execution = new Execution(store.db);
  new Constraints(store, { scopeOf: () => null });
  new SkillProposals(store, fake<UserSkills>({}));
  t.after(() => execution.close?.());
  const journal = createJournal(store),
    episodes = createEpisodes(store);
  const desks = createDesks({
    store,
    startChat: async () => {
      throw new Error('unused');
    },
    discardChat: async () => {},
    episodes,
    journal,
    owner: 'owner',
  });
  const record = createConversationRecord({ store, journal, episodes });
  const search = createSearch({ store, knowledge, compactions, privacy });
  t.after(() => store.close());
  const query = search.query;
  search.query = (...args) => {
    const output = query(...args);
    assert.deepEqual(
      parseSearchResults(output),
      output,
      'the generated client preserves every producer field',
    );
    return output;
  };
  let runs = 0;
  const bot = (_label: string, name: string, owner: string) => {
    const id = randomUUID();
    store.db
      .prepare('INSERT INTO bots VALUES (?,?,?,?,?,?)')
      .run(id, name, 'Helps.', 'openai', 'gpt-4.1', new Date().toISOString());
    privacy.recordBot(id, owner);
    return id;
  };
  const desk = (botId: string, account: string) => {
    const id = randomUUID();
    store.addChat(id, botId, '', null);
    store.setThread(id, botId, 'desk', desks.audienceOf(account));
    privacy.recordChat(id, account);
    episodes.open(id, 'New chapter');
    return id;
  };
  const said = (chatId: string, text: string, account = 'owner') => {
    const run = { id: `run-${++runs}`, requestId: `req-${runs}` };
    desks.recordMessage(chatId, run, text, {
      source: 'owner',
      words: 'person',
      account,
    } as MessageOrigin);
    return run;
  };
  return { store, privacy, knowledge, compactions, journal, record, search, bot, desk, said, work };
}

test('A1: a reply, a result and a decision are found by a word in them, with a citation and an anchor, and only by their own account', (t) => {
  const h = fixture(t);
  const pa = h.bot('pa', 'PA', 'owner'),
    other = h.bot('friend-bot', 'Friend PA', 'account:friend');
  const mine = h.desk(pa, 'owner'),
    theirs = h.desk(other, 'account:friend');
  const run = h.said(mine, 'Chase the council about the levy receipt');
  const reply = h.record.reply(mine, run, {
    text: 'I emailed the council; the levy receipt should arrive by Friday.',
    piEntryId: '7',
  });
  const result = h.record.result(mine, {
    id: 'wake-1',
    title: 'Boiler service',
    text: 'Wake result · Done · the engineer confirmed Thursday',
    origin: 'wake',
  });
  const decision = h.record.decision(mine, {
    id: 'card-1',
    kind: 'policy',
    summary: 'git push to origin',
    decision: 'deny',
    account: 'owner',
  });
  h.said(theirs, 'Secret levy plans for the cottage', 'account:friend');

  const found = (q: string, account = 'owner') => h.search.query(account, { q }).results;
  const byReply = found('levy receipt').find((r) => r.citation === `journal:${reply!.id}`);
  assert.deepEqual(
    [byReply!.kind, byReply!.role, byReply!.botName, byReply!.anchor],
    ['message', 'bot', 'PA', `entry-${reply!.id}`],
  );
  assert.equal(found('engineer Thursday')[0]!.citation, `journal:${result!.id}`);
  assert.equal(found('engineer')[0]!.kind, 'result');
  assert.deepEqual(
    found('push origin').map((r) => [r.kind, r.citation]),
    [['decision', `journal:${decision!.id}`]],
  );
  assert.equal(
    h.search.query('owner', { q: 'levy', kinds: 'decision' }).results.length,
    0,
    'the kinds filter narrows it',
  );

  assert.deepEqual(
    found('levy', 'account:friend').map((r) => r.chatId),
    [theirs],
  );
  assert.equal(found('engineer', 'account:friend').length, 0);
  assert.ok(found('levy').every((r) => r.chatId === mine));

  assert.equal(found('"levy receipt" AND NOT (zzzz*)').length > 0, true);
  assert.equal(found('where did we leave the levy receipt?').length > 0, true);
  assert.throws(() => h.search.query('owner', { q: 'x'.repeat(501) }), SearchError);

  h.work.open(mine, 'owner', {
    title: 'Renew the boiler contract',
    doneWhen: 'The renewal is signed',
  });
  const note = h.knowledge.save(pa, {
    note: { title: 'Boiler engineer', body: 'Visits happen on Thursday mornings.', tags: ['home'] },
  });
  assert.deepEqual(
    found('boiler')
      .map((r) => r.kind)
      .sort(),
    ['knowledge', 'result', 'work_item'],
  );
  assert.equal(
    found('boiler').find((r) => r.kind === 'knowledge')!.citation,
    `knowledge:${note.id}@${note.revision}`,
  );
  assert.equal(found('boiler', 'account:friend').length, 0);
  assert.ok(
    h.search
      .query('owner', { q: 'boiler', kinds: 'work_item' })
      .results.every((r) => r.kind === 'work_item'),
  );
});

test('A3: the indexes rebuild at boot and after a knowledge publish, and finding things writes nothing', (t) => {
  const h = fixture(t);
  const pa = h.bot('pa', 'PA', 'owner');
  const chat = h.desk(pa, 'owner');
  h.said(chat, 'Book the harbour restaurant for Saturday');
  const q = (word: string) => h.search.query('owner', { q: word }).results;

  h.store.db.exec('DELETE FROM journal_fts; DELETE FROM knowledge_fts');
  assert.equal(q('harbour').length, 0);
  h.search.reindex();
  assert.equal(q('harbour').length, 1);

  h.knowledge.save(pa, { note: { title: 'Allergy', body: 'Priya cannot eat shellfish.' } });
  assert.equal(q('shellfish')[0]!.kind, 'knowledge');

  const { item } = h.work.open(chat, 'owner', { title: 'Order the jam', doneWhen: 'It arrives' });
  h.work.update(chat, 'owner', {
    id: item.id,
    expectedRevision: item.revision,
    nextAction: 'Phone the marmalade supplier',
  });
  h.store.db
    .prepare('INSERT INTO artifacts VALUES (?,?,?,?,?,?,?)')
    .run(
      'file-1',
      'saved:file-1',
      'quarterly-budget.pdf',
      3,
      'hash',
      Buffer.from('abc'),
      Date.now(),
    );
  h.store.db
    .prepare('INSERT INTO artifact_saves VALUES (?,?,?,?,?,?)')
    .run('file-1', pa, chat, '4', 'owner', 'key-1');
  const insertConstraint = h.store.db.prepare(
    'INSERT INTO constraints(id,botId,account,text,kind,source,status,revision,created,updated) VALUES (?,?,?,?,?,?,?,1,1,1)',
  );
  insertConstraint.run(
    'c-1',
    pa,
    'owner',
    'Never book the garage on Sundays',
    'rule',
    'person',
    'active',
  );
  insertConstraint.run(
    'c-2',
    pa,
    'owner',
    'Maybe skip the garage lunch',
    'rule',
    'dream',
    'pending',
  );
  h.store.db
    .prepare(
      "INSERT INTO skill_proposals(id,chatId,botId,requestId,account,payload,created) VALUES ('p-1',?,?,'r-1','owner','not json',1)",
    )
    .run(chat, pa);
  const writes = () => (h.store.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n;
  const before = writes();
  assert.deepEqual(
    q('garage')
      .map((r) => r.kind)
      .sort(),
    ['constraint', 'proposal'],
  );
  assert.deepEqual(
    q('marmalade').map((r) => r.kind),
    ['work_item'],
  );
  assert.deepEqual(
    q('quarterly budget').map((r) => [r.kind, r.citation]),
    [['artifact', 'artifact:file-1']],
    'a saved Library file is searchable under its account',
  );
  assert.equal(h.search.query('account:friend', { q: 'quarterly' }).results.length, 0);
  q('harbour');
  q('shellfish');
  h.search.timeToFind('owner');
  assert.equal(writes(), before, 'searching writes nothing');
  h.store.db.prepare('DELETE FROM artifacts WHERE id=?').run('file-1');
  assert.equal(q('quarterly').length, 0, 'removing the file removes its words');
});

test('A4: journal_search returns at most 3 entries of at most 600 characters, from the bot’s own conversation with that person only', (t) => {
  const h = fixture(t);
  const pa = h.bot('pa', 'PA', 'owner'),
    other = h.bot('friend-bot', 'Friend PA', 'account:friend');
  const mine = h.desk(pa, 'owner'),
    theirs = h.desk(other, 'account:friend');
  for (let i = 0; i < 5; i++)
    h.said(mine, `Pricing note ${i}: ${'the quarterly pricing figure was agreed '.repeat(40)}`);
  h.said(theirs, 'Pricing for the friend: do not share', 'account:friend');
  const chat = h.store.chat(mine);

  const entries = h.search.forBot(chat, { query: 'quarterly pricing', limit: 10 });
  assert.equal(entries.length, 3);
  assert.ok(
    entries.every(
      (entry) => entry.text.length <= 600 && /^journal:message-run-\d+$/.test(entry.citation),
    ),
  );
  assert.ok(entries.every((entry) => !entry.text.includes('account:friend')));
  const running = h.said(mine, 'Remind me about the wibble invoice');
  assert.equal(h.search.forBot(chat, { query: 'wibble' }).length, 1);
  assert.deepEqual(
    h.search.forBot(chat, { query: 'wibble', exceptRun: running.id }),
    [],
    'the bot already has the request it is working on, so a search leaves it out',
  );
  assert.equal(
    h.search.forBot(h.store.chat(theirs), { query: 'pricing' }).length,
    1,
    'the friend’s bot reads only the friend’s conversation',
  );

  const loose = randomUUID();
  h.store.addChat(loose, pa, 'Delegated', null);
  assert.throws(
    () => h.search.forBot(h.store.chat(loose), { query: 'pricing' }),
    /own conversation/,
  );
});

test('deleting a bot leaves none of its words in any search index', (t) => {
  const h = fixture(t);
  const pa = h.bot('pa', 'PA', 'owner');
  const chat = h.desk(pa, 'owner');
  h.said(chat, 'The mortgage broker is called Okonkwo');
  h.knowledge.save(pa, { note: { title: 'Broker', body: 'Okonkwo handles the remortgage.' } });
  h.work.open(chat, 'owner', { title: 'Call Okonkwo', doneWhen: 'Rate fixed' });
  assert.equal(h.search.query('owner', { q: 'Okonkwo' }).results.length, 3);
  const old = h.said(chat, 'Earlier talk');
  h.compactions.claim(chat, {
    reason: 'threshold',
    entries: [{ id: 1, kind: 'botroom.input', data: { runId: old.id } }],
    firstKept: '2',
  });
  assert.equal(
    (h.store.db.prepare('SELECT COUNT(*) AS n FROM compaction_runs').get() as { n: number }).n,
    1,
  );
  h.knowledge.removeBot(pa);
  deleteBot(h.store, { botId: pa, confirmName: 'PA', owns: () => true });
  const left = (table: string) =>
    (
      h.store.db
        .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${table} MATCH 'okonkwo'`)
        .get() as { n: number }
    ).n;
  assert.deepEqual(['journal_fts', 'knowledge_fts', 'records_fts'].map(left), [0, 0, 0]);
  assert.equal(
    (h.store.db.prepare('SELECT COUNT(*) AS n FROM compaction_runs').get() as { n: number }).n,
    0,
  );
});
