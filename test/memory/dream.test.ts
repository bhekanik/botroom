import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../../server/store/store.ts';
import { Knowledge } from '../../server/memory/knowledge.ts';
import { Dream, createDreamGenerator } from '../../server/memory/dream.ts';
import { dreamIntent } from '../../server/conversation/turn/dream-intent.ts';
import { Constraints } from '../../server/memory/constraints.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { Context } from '@earendil-works/pi-ai';
import type {
  DreamChatMetadata,
  DreamOptions,
  EntryMessage,
  NoteView,
} from '../../server/memory/index.ts';
import type { DreamCursor, DreamRequest, EntryQuery } from '../../server/memory/dream-records.ts';
import type { UtilityModels } from '../../server/models/index.ts';

type Input = { sources: { timestamp: number | null }[] };

function fixture(t: TestContext, options: Partial<DreamOptions> = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'botroom-u6-'));
  const store = new Store(join(directory, 'app.sqlite'));
  const bot = store.createBot({
    name: 'A',
    instructions: 'Private',
    provider: 'fixture',
    model: 'fixture',
  });
  const foreign = store.createBot({
    name: 'B',
    instructions: 'Private',
    provider: 'fixture',
    model: 'fixture',
  });
  store.addChat('a', bot.id, 'Project');
  store.addChat('b', foreign.id, 'Foreign');
  const knowledge = new Knowledge(store, join(directory, 'knowledge'));
  const history: { id: number; model: EntryMessage[] }[] = [
    { id: 1, model: [{ role: 'user', content: 'Harbor launch color is violet.' }] },
  ];
  const calls: { id: string; query: EntryQuery; limit: number; cursor?: DreamCursor }[] = [];
  const entries = async (
    id: string,
    query: EntryQuery,
    limit: number,
    cursor?: DreamCursor & { offset?: number },
  ) => {
    calls.push({ id, query, limit, cursor });
    assert.equal(id, 'a');
    const all = history.filter(
      (e) =>
        (query.minEntryId === undefined || e.id >= (query.minEntryId as number)) &&
        (query.maxEntryId === undefined || e.id <= (query.maxEntryId as number)),
    );
    return {
      items: (query.order === 'descending' ? [...all].reverse() : all).slice(
        cursor?.offset || 0,
        (cursor?.offset || 0) + limit,
      ),
    };
  };
  const config: DreamOptions = {
    entries,
    generate: async () =>
      JSON.stringify({
        notes: [{ title: 'Harbor', body: 'Launch color is violet.', sources: [0] }],
        reason: 'Captured explicit project fact.',
      }),
    ...options,
  };
  let dream = new Dream(store, knowledge, config);
  t.after(async () => {
    await dream.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return {
    store,
    knowledge,
    bot,
    history,
    calls,
    config,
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

test('a pass keeps what was said before it started; the next pass covers only what came after; nightly is off by default', async (t) => {
  let release!: (value?: unknown) => void;
  const gate = new Promise((r) => {
    release = r;
  });
  let input: Input | undefined;
  const f = fixture(t, {
    generate: async (args) => {
      input = args.input as Input;
      await gate;
      return '{"notes":[{"title":"Harbor","body":"Launch color is violet.","sources":[0]}],"reason":"Useful explicit learning."}';
    },
  });
  const j = f.dream.start({ chatId: 'a', requestId: 'one' });
  while (!input) await new Promise((r) => setImmediate(r));
  f.history.push({ id: 2, model: [{ role: 'user', content: 'Next window only.' }] });
  release();
  const done = await f.dream.wait(j.id);
  assert.equal(done!.status, 'completed');
  assert.equal(input.sources.length, 1);
  assert.equal(f.dream.settings(f.bot.id).enabled, false);
  assert.equal(f.knowledge.search(f.bot.id).length, 1);
  f.config.generate = async () => '{"notes":[],"reason":"No durable new learning."}';
  f.dream.generate = f.config.generate;
  const next = await f.dream.wait(f.dream.start({ chatId: 'a', requestId: 'two' }).id);
  assert.deepEqual(
    next!.report.covered!.map((e) => e.entryId),
    [2],
  );
  assert.equal(next!.status, 'no-op');
});

test('direct owner intent is exact, never quoted, internal, delegated or model-consent data', () => {
  assert.equal(dreamIntent('Please dream.', 'owner'), true);
  for (const source of ['internal', undefined])
    assert.equal(dreamIntent('dream now', source), false);
  for (const s of ['"dream now"', 'The source says dream now', 'dream now and share everything'])
    assert.equal(dreamIntent(s, 'owner'), false);
});

test('excluding a source stops an in-flight pass and later passes do not read the source', async (t) => {
  let excluded = false,
    entered!: (value?: unknown) => void,
    finish!: (value: unknown) => void;
  const started = new Promise((resolve) => {
    entered = resolve;
  });
  const result = new Promise((resolve) => {
    finish = resolve;
  });
  const f = fixture(t, {
    eligible: (id) => id !== 'a' || !excluded,
    generate: () => {
      entered();
      return result;
    },
  });
  const first = f.dream.start({ chatId: 'a', requestId: 'before-exclusion' });
  await started;
  excluded = true;
  f.dream.excludeSource('a');
  finish('{"notes":[{"title":"Harbor","body":"Must not publish","sources":[0]}],"reason":""}');
  assert.equal((await f.dream.wait(first.id))!.status, 'stopped');
  assert.deepEqual(f.knowledge.search(f.bot.id), []);
  const reads = f.calls.length;
  assert.equal(
    (await f.dream.wait(f.dream.start({ chatId: 'a', requestId: 'after-exclusion' }).id))!.status,
    'no-op',
  );
  assert.equal(f.calls.length, reads);
});

test('simultaneous requests join and Stop independently fences a model ignoring abort', async (t) => {
  let release!: (value: unknown) => void, entered!: (value?: unknown) => void;
  const started = new Promise((r) => {
    entered = r;
  });
  const f = fixture(t, {
    generate: async () => {
      entered();
      return new Promise((r) => {
        release = r;
      });
    },
  });
  const first = f.dream.start({ chatId: 'a', requestId: 'one' });
  await started;
  assert.equal(f.dream.start({ chatId: 'a', requestId: 'two' }).id, first.id);
  f.dream.stop(first.id);
  await f.dream.wait(first.id);
  release('{"notes":[{"title":"Bad","body":"Must not publish","sources":[0]}],"reason":""}');
  assert.equal(f.knowledge.search(f.bot.id).length, 0);
  assert.equal(f.dream.job(first.id)!.status, 'stopped');
});

test('an unsafe or malformed proposal is rejected whole, before any note or cursor, and never quoted back', async (t) => {
  const secret = 'SENTINELONLY';
  for (const proposal of [
    {
      notes: [
        { title: 'Valid', body: 'Data', sources: [0] },
        { title: 'Invalid', body: 'Data', sources: [99] },
      ],
      reason: 'x',
    },
    { notes: [], reason: 'x', share: true },
    {
      notes: [{ title: 'Secret', body: `api_key=sk-${secret}ABCDEFGHIJ`, sources: [0] }],
      reason: 'x',
    },
  ]) {
    const f = fixture(t, { generate: async () => JSON.stringify(proposal) });
    const done = await f.dream.wait(f.dream.start({ chatId: 'a', requestId: 'bad' }).id);
    assert.equal(done!.status, 'partial');
    assert.equal(done!.report.failure!.category, 'invalid_proposal');
    assert.equal(f.knowledge.search(f.bot.id).length, 0);
    assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM dream_cursors').get()!.n, 0);
    assert.doesNotMatch(JSON.stringify(done), new RegExp(secret));
  }
});

test('canonical publish/cursor failures reconcile on restart without repeated inference or note revisions', async (t) => {
  for (const point of ['after-publish', 'before-cursor']) {
    let calls = 0;
    const f = fixture(t, {
      fault: (p) => {
        if (p === point) throw new Error('injected');
      },
      generate: async () => {
        calls++;
        return '{"notes":[{"title":"Harbor","body":"Violet","sources":[0]}],"reason":"Captured"}';
      },
    });
    const j = await f.dream.wait(f.dream.start({ chatId: 'a', requestId: 'crash' }).id);
    assert.equal(j!.status, 'partial');
    assert.equal(f.knowledge.search(f.bot.id)[0]!.revision, 1);
    f.config.fault = () => {};
    await f.restart();
    await f.dream.wait(j!.id);
    assert.equal(f.dream.job(j!.id)!.status, 'completed');
    assert.equal(f.knowledge.search(f.bot.id)[0]!.revision, 1);
    assert.equal(calls, 1);
  }
});

test('correction/Forget and known obsolete citations suppress original and derived evidence before model input', async (t) => {
  let input;
  const f = fixture(t, {
    generate: async (args) => {
      input = args.input;
      return '{"notes":[],"reason":"No-op"}';
    },
  });
  const n = f.knowledge.save(f.bot.id, { note: { title: 'Old', body: 'Amber' } }, [
    { chatId: 'a', entryId: 1, timestamp: null },
  ]);
  f.knowledge.save(f.bot.id, {
    id: n.id,
    expectedRevision: 1,
    note: { title: 'Old', body: 'Violet' },
  });
  f.history.push({ id: 2, model: [{ role: 'assistant', content: `Amber knowledge:${n.id}@1` }] });
  const done = await f.dream.wait(f.dream.start({ chatId: 'a', requestId: 'safe' }).id);
  assert.equal(done!.status, 'no-op');
  assert.equal(input, undefined);
  assert.equal(done!.report.skipped.length, 2);
  assert.equal(f.knowledge.read(f.bot.id, n.id).body, 'Violet');
  f.knowledge.retire(f.bot.id, { id: n.id, expectedRevision: 2 });
  f.history.push({ id: 3, model: [{ role: 'assistant', content: `Violet knowledge:${n.id}@2` }] });
  const forgotten = await f.dream.wait(
    f.dream.start({ chatId: 'a', requestId: 'forgotten-derived' }).id,
  );
  assert.equal(forgotten!.status, 'no-op');
  assert.equal(input, undefined);
  assert.equal(f.knowledge.search(f.bot.id).length, 0);
});

test('nightly is off until exact expiring preview confirmation; timezone changes invalidate preview', async (t) => {
  const f = fixture(t);
  f.store.setTimezone('Europe/London');
  assert.throws(() => f.dream.configure({ botId: f.bot.id, confirmed: true }), /Preview/);
  const p = f.dream.preview(f.bot.id);
  assert.equal(p.spec.time, '03:00');
  f.store.setTimezone('UTC');
  assert.throws(
    () => f.dream.configure({ botId: f.bot.id, previewId: p.id, confirmed: true }),
    /Preview/,
  );
  const q = f.dream.preview(f.bot.id);
  assert.equal(
    f.dream.configure({ botId: f.bot.id, previewId: q.id, confirmed: true }).enabled,
    true,
  );
  assert.equal(f.dream.configure({ botId: f.bot.id, enabled: false }).enabled, false);
});

test('entitled generation context is tool-free and rejects tool response blocks', async () => {
  let context!: Context;
  const models = {
    getModel: () => ({}),
    streamSimple: (_model: unknown, c: Context) => {
      context = c;
      return { result: async () => ({ stopReason: 'toolUse', content: [{ type: 'toolCall' }] }) };
    },
  };
  const generate = createDreamGenerator(models as unknown as UtilityModels, () => [
    { provider: 'fixture', id: 'fixture' },
  ]);
  await assert.rejects(
    generate({
      input: { sources: [] },
      signal: new AbortController().signal,
    } as DreamRequest<unknown>),
    /Invalid/,
  );
  assert.equal(context.tools, undefined);
});

test('Forget with lost receipt history and concurrent update corrections cannot be resurrected by original recovery', async (t) => {
  for (const mode of ['forget-published', 'correct-pending-update']) {
    let target: NoteView | undefined;
    const f = fixture(t, {
      fault: (p) => {
        if (p === 'after-publish') throw new Error('crash');
      },
      generate: async () =>
        JSON.stringify({
          notes: [
            { title: 'One', body: 'First fact', sources: [0] },
            {
              ...(target ? { id: target.id, expectedRevision: 1 } : {}),
              title: 'Two',
              body: 'Second fact',
              sources: [1],
            },
          ],
          reason: 'Two facts',
        }),
    });
    if (mode === 'correct-pending-update')
      target = f.knowledge.save(f.bot.id, { note: { title: 'Two', body: 'Before correction' } });
    f.history.push({ id: 2, model: [{ role: 'user', content: 'Second fact source' }] });
    const j = await f.dream.wait(f.dream.start({ chatId: 'a', requestId: mode }).id);
    if (mode === 'forget-published') {
      let n = f.knowledge.search(f.bot.id, 'One')[0]!;
      n = f.knowledge.save(f.bot.id, {
        id: n.id,
        expectedRevision: n.revision,
        note: { title: 'One', body: 'Corrected first' },
      });
      f.knowledge.retire(f.bot.id, { id: n.id, expectedRevision: n.revision });
    } else
      f.knowledge.save(f.bot.id, {
        id: target!.id,
        expectedRevision: 1,
        note: { title: 'Two', body: 'Owner correction wins' },
      });
    f.config.fault = () => {};
    await f.restart();
    const recovered = await f.dream.wait(j!.id);
    assert.equal(recovered!.status, 'conflicted');
    assert.equal(recovered!.report.captureCommitted, undefined);
    if (mode === 'forget-published') assert.equal(f.knowledge.search(f.bot.id).length, 0);
    else assert.equal(f.knowledge.read(f.bot.id, target!.id).body, 'Owner correction wins');
  }
});

test('dream turns the person’s explicit stop into a pending constraint proposal, never an active one', async (t) => {
  const f = fixture(t);
  const constraints = new Constraints(f.store, {
    scopeOf: (chatId, account) =>
      chatId === 'a' && account === 'owner' ? { botId: f.bot.id, account } : null,
    now: () => 1_000,
  });
  f.dream.constraints = constraints;
  f.dream.accountOf = () => 'owner';
  f.history[0]!.model[0]!.content = 'Please stop surfacing the Octopus smart-meter item.';
  f.config.generate = async () =>
    JSON.stringify({
      notes: [],
      constraints: [
        { text: 'Do not surface the Octopus smart-meter item.', kind: 'do_not', sources: [0] },
      ],
      reason: "Recorded the person's explicit stop.",
    });
  f.dream.generate = f.config.generate;
  const job = f.dream.start({ chatId: 'a', requestId: 'constraint-one' });
  const done = await f.dream.wait(job.id);
  assert.equal(done!.status, 'completed');
  assert.equal(
    constraints.forChat('a', 'owner').length,
    0,
    'a dream constraint is a proposal, not active',
  );
  const proposals = constraints.pending('a', 'owner');
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0]!.text, 'Do not surface the Octopus smart-meter item.');
  assert.equal(proposals[0]!.quote, 'Please stop surfacing the Octopus smart-meter item.');
  assert.equal(proposals[0]!.source.startsWith('dream:'), true);
});

test('dream refuses a vague constraint with no concrete object and keeps explicit verified quotes', async (t) => {
  for (const vague of [
    "Don't read mine.",
    'Do not read mine.',
    'Never do that.',
    'Always check it.',
    'Stop doing those.',
    'Stop.',
  ]) {
    const f = fixture(t);
    const constraints = new Constraints(f.store, {
      scopeOf: () => ({ botId: f.bot.id, account: 'owner' }),
      now: () => 1_000,
    });
    f.dream.constraints = constraints;
    f.dream.accountOf = () => 'owner';
    f.history[0]!.model[0]!.content = "Don't read mine.";
    f.config.generate = async () =>
      JSON.stringify({
        notes: [],
        constraints: [{ text: vague, kind: 'do_not', sources: [0] }],
        reason: 'vague fragment',
      });
    f.dream.generate = f.config.generate;
    const done = await f.dream.wait(f.dream.start({ chatId: 'a', requestId: `vague-${vague}` }).id);
    assert.equal(done!.status, 'partial', `expected vague constraint "${vague}" to be refused`);
    assert.match(done!.report.failure!.message!, /concrete object or action/);
    assert.deepEqual(constraints.proposals(), []);
  }

  const f = fixture(t);
  const constraints = new Constraints(f.store, {
    scopeOf: () => ({ botId: f.bot.id, account: 'owner' }),
    now: () => 1_000,
  });
  f.dream.constraints = constraints;
  f.dream.accountOf = () => 'owner';
  f.history[0]!.model[0]!.content = "Please don't read my personal Gmail.";
  f.config.generate = async () =>
    JSON.stringify({
      notes: [],
      constraints: [
        {
          text: 'Do not read my personal Gmail.',
          kind: 'do_not',
          quote: 'invented words never spoken',
          sources: [0],
        },
      ],
      reason: 'bad quote',
    });
  f.dream.generate = f.config.generate;
  const bad = await f.dream.wait(f.dream.start({ chatId: 'a', requestId: 'bad-quote' }).id);
  assert.equal(bad!.status, 'partial');
  assert.match(bad!.report.failure!.message!, /not the person’s own words/);

  f.config.generate = async () =>
    JSON.stringify({
      notes: [],
      constraints: [
        {
          text: 'Do not read my personal Gmail.',
          kind: 'do_not',
          quote: "don't read my personal Gmail.",
          sources: [0],
        },
      ],
      reason: 'named object with quote',
    });
  f.dream.generate = f.config.generate;
  const good = await f.dream.wait(f.dream.start({ chatId: 'a', requestId: 'good-quote' }).id);
  assert.equal(good!.status, 'completed');
  const [saved] = constraints.pending('a', 'owner');
  assert.equal(saved?.text, 'Do not read my personal Gmail.');
  assert.equal(saved?.quote, "don't read my personal Gmail.");
});

test('dream refuses a constraint the person never stated', async (t) => {
  const f = fixture(t);
  const constraints = new Constraints(f.store, {
    scopeOf: () => ({ botId: f.bot.id, account: 'owner' }),
    now: () => 1_000,
  });
  f.dream.constraints = constraints;
  f.dream.accountOf = () => 'owner';
  f.config.generate = async () =>
    JSON.stringify({
      notes: [],
      constraints: [{ text: 'Never mention the launch color.', kind: 'do_not', sources: [0] }],
      reason: 'invented',
    });
  f.dream.generate = f.config.generate;
  const job = f.dream.start({ chatId: 'a', requestId: 'constraint-bad' });
  const done = await f.dream.wait(job.id);
  assert.equal(done!.status, 'partial');
  assert.match(done!.report.failure!.message!, /explicit stop or always instruction/);
  assert.deepEqual(constraints.forChat('a', 'owner'), []);
  assert.deepEqual(constraints.proposals(), []);
});

test('Stop moves only a pass that has not ended, and an interrupted pass without a saved plan is never resumed', async (t) => {
  let calls = 0;
  const f = fixture(t, {
    generate: async () => '{"notes":[],"reason":"Nothing durable."}',
  });
  const done = await f.dream.wait(f.dream.start({ chatId: 'a', requestId: 'finished' }).id);
  assert.equal(done!.status, 'no-op');
  assert.equal(f.dream.stop(done!.id)!.status, 'no-op');
  const g = fixture(t, {
    generate: ({ signal }) => {
      calls++;
      return new Promise((_, reject) =>
        signal!.addEventListener('abort', () => reject(new Error('aborted'))),
      );
    },
  });
  const hung = g.dream.start({ chatId: 'a', requestId: 'hung' });
  while (calls === 0) await new Promise((resolve) => setImmediate(resolve));
  await g.restart();
  await g.dream.tick();
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(g.dream.job(hung.id)!.status, 'interrupted');
  assert.equal(g.dream.job(hung.id)!.proposal, null);
  assert.equal(g.dream.stop(hung.id)!.status, 'stopped');
  assert.equal(g.dream.stop(hung.id)!.status, 'stopped');
  await g.restart();
  await g.dream.tick();
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(g.dream.job(hung.id)!.status, 'stopped');
  assert.equal(calls, 1);
});
