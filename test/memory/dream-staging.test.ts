import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';

import type { DreamJob, DreamOptions, EntryMessage, NoteView } from '../../server/memory/index.ts';

import { lab, said } from '../support/dream-lab.ts';

test(
  'a failed verify publishes nothing and leaves the cursor where it was',
  { timeout: 60000 },
  async (t) => {
    const h = await lab(t);
    await h.say('First fact for the cap.');
    await h.say('Second fact for the cap.');
    const now = new Date().toISOString();
    for (let i = 0; i < 499; i++) {
      const id = randomUUID();
      writeFileSync(
        join(h.knowledgeDir, `${id}.md`),
        h.runtime.knowledge.encode({
          id,
          botId: h.bot.id,
          revision: 1,
          scope: 'private',
          status: 'active',
          sources: [],
          blockedSources: [],
          created: now,
          observed: now,
          title: `Seed ${i}`,
          body: 'Seed.',
          type: 'fact',
          tags: [],
          links: [],
          claim: 'observation',
          eventTime: null,
          validFrom: null,
          validUntil: null,
          confidence: 1,
          sensitivity: 'ordinary',
          history: [],
        }),
        { mode: 0o600 },
      );
    }
    h.runtime.knowledge.rebuild();
    const before = h.files();
    h.script.answer = (input) =>
      JSON.stringify({
        notes: [
          { title: 'One', body: 'First fact.', sources: [said(input, 'First fact for the cap.')] },
          {
            title: 'Two',
            body: 'Second fact.',
            sources: [said(input, 'Second fact for the cap.')],
          },
        ],
        reason: 'Two facts.',
      });
    const job = await h.dream('over-cap');
    assert.equal(job.status, 'conflicted');
    assert.deepEqual(job.verifier, ['size_caps']);
    assert.equal(job.report.failure!.category, 'verifier');
    assert.deepEqual(h.files(), before, 'no dream write reached the canonical notes');
    assert.equal(
      h.runtime.store.db
        .prepare('SELECT COUNT(*) AS n FROM dream_cursors WHERE chatId=?')
        .get(h.chat.id)!.n,
      0,
    );
  },
);

test(
  'a live write while the pass runs ends it conflicted and the pass overwrites nothing',
  { timeout: 60000 },
  async (t) => {
    const h = await lab(t);
    await h.say('The harbor launch colour is violet.');
    let release!: (value?: unknown) => void, entered!: (value?: unknown) => void;
    h.script.gate = new Promise((resolve) => {
      release = resolve;
    });
    const inside = new Promise((resolve) => {
      entered = resolve;
    });
    h.script.entered = entered;
    h.script.answer = (input) =>
      JSON.stringify({
        notes: [
          {
            title: 'Harbor',
            body: 'Launch colour is violet.',
            sources: [said(input, 'The harbor launch colour is violet.')],
          },
        ],
        reason: 'Kept the colour.',
      });
    const started = h.runtime.dream.start({ chatId: h.chat.id, requestId: 'fenced' });
    await inside;
    h.runtime.knowledge.save(h.bot.id, { note: { title: 'Dentist', body: 'Tuesday at nine.' } });
    const before = h.files();
    release();
    const job = await h.runtime.dream.wait(started.id);
    assert.equal(job!.status, 'conflicted');
    assert.equal(job!.report.failure!.category, 'live_write');
    assert.deepEqual(h.files(), before);
  },
);

test(
  'undo restores every preimage and removes every created note, byte for byte, and leaves a later unrelated note alone',
  { timeout: 60000 },
  async (t) => {
    const h = await lab(t);
    await h.say('The harbor launch colour is violet.');
    const [first] = await h.source();
    const harbor = h.runtime.knowledge.save(
      h.bot.id,
      { note: { title: 'Harbor', body: 'Launch colour is amber.' } },
      [first!],
    );
    await h.say('The venue is the Old Hall.');
    const before = h.files();
    h.script.answer = (input) =>
      JSON.stringify({
        notes: [
          {
            id: harbor.id,
            expectedRevision: 1,
            title: 'Harbor',
            body: 'Launch colour is violet.',
            sources: [said(input, 'The harbor launch colour is violet.')],
          },
          {
            title: 'Venue',
            body: 'The venue is the Old Hall.',
            sources: [said(input, 'The venue is the Old Hall.')],
          },
        ],
        reason: 'Corrected the colour and kept the venue.',
      });
    const job = await h.dream('night');
    assert.equal(job.status, 'completed');
    const dentist = h.runtime.knowledge.save(h.bot.id, {
      note: { title: 'Dentist', body: 'Tuesday at nine.' },
    });
    const undone = await h.post(`/api/v1/dream-jobs/${job.id}/undo`);
    assert.equal(undone.status, 200, JSON.stringify(undone.body));
    assert.deepEqual([undone.body.data.restored, undone.body.data.removed], [1, 1]);
    const after = h.files();
    const dentistFile = `${dentist.id}.md`;
    assert.ok(after[dentistFile], 'the later note is kept');
    delete after[dentistFile];
    assert.deepEqual(after, before, 'the store is byte for byte what it was before the pass');
    assert.equal(h.runtime.knowledge.search(h.bot.id, 'Venue').length, 0, 'the index is rebuilt');
    assert.equal(h.runtime.knowledge.read(h.bot.id, harbor.id).body, 'Launch colour is amber.');
  },
);

test(
  'undo is refused, and changes nothing, when a later change touched a note the pass wrote',
  { timeout: 60000 },
  async (t) => {
    const h = await lab(t);
    await h.say('The harbor launch colour is violet.');
    await h.say('The venue is the Old Hall.');
    h.script.answer = (input) =>
      JSON.stringify({
        notes: [
          {
            title: 'Harbor',
            body: 'Launch colour is violet.',
            sources: [said(input, 'The harbor launch colour is violet.')],
          },
          {
            title: 'Venue',
            body: 'The venue is the Old Hall.',
            sources: [said(input, 'The venue is the Old Hall.')],
          },
        ],
        reason: 'Two facts.',
      });
    const job = await h.dream('night');
    assert.equal(job.status, 'completed');
    const venue = h.runtime.knowledge.search(h.bot.id, 'Venue')[0]!;
    h.runtime.knowledge.save(h.bot.id, {
      id: venue.id,
      expectedRevision: venue.revision,
      note: { title: 'Venue', body: 'The venue moved to the New Hall.' },
    });
    const before = h.files();
    const refused = await h.post(`/api/v1/dream-jobs/${job.id}/undo`);
    assert.equal(refused.status, 409);
    assert.deepEqual(h.files(), before);
  },
);

test('only the latest published pass can be undone', { timeout: 60000 }, async (t) => {
  const h = await lab(t);
  await h.say('The harbor launch colour is violet.');
  h.script.answer = (input) =>
    JSON.stringify({
      notes: [
        {
          title: 'Harbor',
          body: 'Launch colour is violet.',
          sources: [said(input, 'The harbor launch colour is violet.')],
        },
      ],
      reason: 'One fact.',
    });
  const first = await h.dream('first');
  assert.equal(first.status, 'completed');
  await h.say('The venue is the Old Hall.');
  h.script.answer = (input) =>
    JSON.stringify({
      notes: [
        {
          title: 'Venue',
          body: 'The venue is the Old Hall.',
          sources: [said(input, 'The venue is the Old Hall.')],
        },
      ],
      reason: 'Another fact.',
    });
  const second = await h.dream('second');
  assert.equal(second.status, 'completed', JSON.stringify(second.report.failure));
  const before = h.files();
  const refused = await h.post(`/api/v1/dream-jobs/${first.id}/undo`);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error.message, /Only the latest dream can be undone/);
  assert.deepEqual(h.files(), before);
  h.script.answer = '{"notes":[],"reason":"Nothing new."}';
  await h.say('Thanks.');
  assert.equal((await h.dream('quiet')).status, 'no-op');
  assert.equal((await h.post(`/api/v1/dream-jobs/${second.id}/undo`)).status, 200);
});

async function engine(t: TestContext, options: Partial<DreamOptions> = {}) {
  const { Store } = await import('../../server/store/store.ts');
  const { Knowledge } = await import('../../server/memory/knowledge.ts');
  const { Dream } = await import('../../server/memory/dream.ts');
  const dir = await mkdtemp(join(tmpdir(), 'dream-staging-engine-'));
  const store = new Store(join(dir, 'app.sqlite'));
  const bot = store.createBot({
    name: 'A',
    instructions: 'Private',
    provider: 'fixture',
    model: 'fixture',
  });
  store.addChat('a', bot.id, 'Desk');
  const knowledge = new Knowledge(store, join(dir, 'knowledge'));
  const history: { id: number; model: EntryMessage[] }[] = [
    { id: 1, model: [{ role: 'user', content: 'First fact.' }] },
    { id: 2, model: [{ role: 'user', content: 'Second fact.' }] },
  ];
  const entries: DreamOptions['entries'] = async (_id, query, limit) => ({
    items: (query.order === 'descending' ? [...history].reverse() : history)
      .filter(
        (e) =>
          (query.minEntryId === undefined || e.id >= (query.minEntryId as number)) &&
          (query.maxEntryId === undefined || e.id <= (query.maxEntryId as number)),
      )
      .slice(0, limit),
  });
  const config = { entries, ...options } as DreamOptions;
  let dream = new Dream(store, knowledge, config);
  t.after(async () => {
    await dream.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const files = () =>
    Object.fromEntries(
      readdirSync(join(dir, 'knowledge'))
        .filter((name) => name.endsWith('.md'))
        .sort()
        .map((name) => [name, readFileSync(join(dir, 'knowledge', name), 'utf8')]),
    );
  return {
    dir,
    store,
    bot,
    knowledge,
    history,
    config,
    files,
    get dream() {
      return dream;
    },
    restart: async () => {
      await dream.close();
      dream = new Dream(store, knowledge, config);
      return dream;
    },
  };
}

test(
  'a pass that crashed between renames recovers from its staged copy, and undo still restores the state before its first rename',
  { timeout: 30000 },
  async (t) => {
    let target!: NoteView;
    const f = await engine(t, {
      fault: (point) => {
        if (point === 'after-publish') throw new Error('crash');
      },
      generate: async () =>
        JSON.stringify({
          notes: [
            { title: 'One', body: 'First fact.', sources: [0] },
            {
              id: target.id,
              expectedRevision: 1,
              title: 'Two',
              body: 'Second fact, extended.',
              sources: [1],
            },
          ],
          reason: 'Two facts.',
        }),
    });
    target = f.knowledge.save(f.bot.id, { note: { title: 'Two', body: 'Second fact.' } });
    const before = f.files();
    const crashed = await f.dream.wait(f.dream.start({ chatId: 'a', requestId: 'crash' }).id);
    assert.equal(crashed!.status, 'partial');
    assert.equal(
      Object.keys(f.files()).length,
      2,
      'the first staged note is live, the second is not',
    );
    f.config.fault = () => {};
    await f.restart();
    const done = await f.dream.wait(crashed!.id);
    assert.equal(done!.status, 'completed');
    f.dream.undo(done!.id);
    assert.deepEqual(f.files(), before);
  },
);
