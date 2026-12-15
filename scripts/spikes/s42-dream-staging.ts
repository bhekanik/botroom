import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  openSync,
  fsyncSync,
  closeSync,
  unlinkSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { Store } from '../../server/store/index.ts';
import { Knowledge } from '../../server/memory/index.ts';
import type { KnowledgeNote, PiEntry } from '../../server/memory/index.ts';

type Fixture = ReturnType<typeof seed>;
type ManifestEntry = { id: string; action: string; before: string | null; staged: string };

const ROUNDS = Number(process.argv[2] ?? 20);
const ENGINE = process.argv.includes('--engine');
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const syncDir = (dir: string) => {
  const fd = openSync(dir, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
};
const writeDurable = (path: string, text: string) => {
  writeFileSync(path, text, { flag: 'w', mode: 0o600 });
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
};

function seed() {
  const directory = mkdtempSync(join(tmpdir(), 'botroom-s42-'));
  const store = new Store(join(directory, 'app.sqlite'));
  const bot = store.createBot({
    name: 'S42',
    instructions: 'Private',
    provider: 'fixture',
    model: 'fixture',
  });
  store.addChat('a', bot.id, 'Desk');
  const knowledge = new Knowledge(store, join(directory, 'knowledge'));
  const body = 'Harbor launch notes. '.repeat(95).slice(0, 2000);
  const now = new Date().toISOString();
  for (let i = 0; i < 496; i++) {
    const id = randomUUID();
    const note: KnowledgeNote = {
      id,
      botId: bot.id,
      revision: 1,
      scope: 'private',
      status: 'active',
      sources: [{ chatId: 'a', entryId: `message-${i}`, timestamp: null }],
      blockedSources: [],
      created: now,
      observed: now,
      title: `Note ${i}`,
      body,
      type: 'fact',
      tags: ['harbor'],
      links: [],
      claim: 'observation',
      eventTime: null,
      validFrom: null,
      validUntil: null,
      confidence: 1,
      sensitivity: 'ordinary',
      history: [],
    };
    writeFileSync(join(directory, 'knowledge', `${id}.md`), knowledge.encode(note), {
      mode: 0o600,
    });
  }
  knowledge.rebuild();
  return { directory, store, bot, knowledge, body };
}

const stats = (list: number[]) => {
  const s = [...list].sort((a, b) => a - b);
  return { median: +s[Math.floor(s.length / 2)]!.toFixed(1), max: +s.at(-1)!.toFixed(1) };
};

function primitives({ directory, bot, knowledge, body }: Fixture) {
  const timings: {
    read: number[];
    stage: number[];
    verify: number[];
    publish: number[];
    undo: number[];
  } = { read: [], stage: [], verify: [], publish: [], undo: [] };
  for (let round = 0; round < ROUNDS; round++) {
    knowledge.decoded.clear();
    let t = performance.now();
    const all = knowledge.records();
    timings.read.push(performance.now() - t);
    const updates = all.slice(round * 2, round * 2 + 2);
    const job = join(directory, 'dream', randomUUID());
    t = performance.now();
    mkdirSync(join(job, 'staging'), { recursive: true });
    mkdirSync(join(job, 'before'), { recursive: true });
    const manifest: ManifestEntry[] = [];
    for (const note of updates) {
      const before = readFileSync(join(directory, 'knowledge', `${note.id}.md`), 'utf8');
      writeDurable(join(job, 'before', `${note.id}.md`), before);
      const staged = knowledge.encode({
        ...note,
        revision: note.revision + 1,
        body: `${body.slice(0, 1990)} (updated)`,
        history: [...note.history, knowledge.encode({ ...note, history: [] })],
      });
      writeDurable(join(job, 'staging', `${note.id}.md`), staged);
      manifest.push({ id: note.id, action: 'update', before: sha(before), staged: sha(staged) });
    }
    for (let i = 0; i < 2; i++) {
      const id = randomUUID(),
        now = new Date().toISOString();
      const staged = knowledge.encode({
        id,
        botId: bot.id,
        revision: 1,
        scope: 'private',
        status: 'active',
        sources: [{ chatId: 'a', entryId: `new-${round}-${i}`, timestamp: null }],
        blockedSources: [],
        created: now,
        observed: now,
        title: `New ${round}-${i}`,
        body,
        type: 'synthesis',
        tags: [],
        links: [],
        claim: 'inference',
        eventTime: null,
        validFrom: null,
        validUntil: null,
        confidence: 1,
        sensitivity: 'ordinary',
        history: [],
      });
      writeDurable(join(job, 'staging', `${id}.md`), staged);
      manifest.push({ id, action: 'create', before: null, staged: sha(staged) });
    }
    writeDurable(join(job, 'staging', 'manifest.json'), JSON.stringify(manifest));
    writeDurable(
      join(job, 'before', 'manifest.json'),
      JSON.stringify(manifest.filter((m) => m.before)),
    );
    syncDir(join(job, 'staging'));
    syncDir(join(job, 'before'));
    timings.stage.push(performance.now() - t);
    t = performance.now();
    const live = knowledge.records(),
      touched = new Set(manifest.map((m) => m.id));
    const after = [
      ...live.filter((n) => !touched.has(n.id)),
      ...manifest.map((m) =>
        knowledge.decode(readFileSync(join(job, 'staging', `${m.id}.md`), 'utf8')),
      ),
    ];
    const ids = new Set(after.map((n) => n.id));
    const failures: string[] = [];
    if (ids.size !== after.length) failures.push('duplicate');
    if (
      after.filter((n) => n.status === 'active').length <
      live.filter((n) => n.status === 'active').length * 0.75
    )
      failures.push('loss_bound');
    for (const n of after) for (const link of n.links) if (!ids.has(link.id)) failures.push('link');
    for (const m of manifest)
      if (
        m.before &&
        sha(readFileSync(join(directory, 'knowledge', `${m.id}.md`), 'utf8')) !== m.before
      )
        failures.push('revision');
    if (failures.length) throw new Error(`verifier failed: ${failures}`);
    timings.verify.push(performance.now() - t);
    t = performance.now();
    for (const m of manifest) {
      const temp = join(directory, 'knowledge', `${m.id}.${randomUUID()}.pending`);
      writeDurable(temp, readFileSync(join(job, 'staging', `${m.id}.md`), 'utf8'));
      renameSync(temp, join(directory, 'knowledge', `${m.id}.md`));
    }
    syncDir(join(directory, 'knowledge'));
    knowledge.rebuild();
    timings.publish.push(performance.now() - t);
    t = performance.now();
    for (const m of manifest)
      if (sha(readFileSync(join(directory, 'knowledge', `${m.id}.md`), 'utf8')) !== m.staged)
        throw new Error('changed since');
    for (const m of manifest) {
      const path = join(directory, 'knowledge', `${m.id}.md`);
      if (m.before) {
        const temp = `${path}.${randomUUID()}.pending`;
        writeDurable(temp, readFileSync(join(job, 'before', `${m.id}.md`), 'utf8'));
        renameSync(temp, path);
      } else unlinkSync(path);
    }
    syncDir(join(directory, 'knowledge'));
    knowledge.rebuild();
    timings.undo.push(performance.now() - t);
    for (const m of manifest)
      if (
        m.before &&
        sha(readFileSync(join(directory, 'knowledge', `${m.id}.md`), 'utf8')) !== m.before
      )
        throw new Error('undo was not byte-exact');
    for (const m of manifest)
      if (!m.before && existsSync(join(directory, 'knowledge', `${m.id}.md`)))
        throw new Error('undo left a created note');
    rmSync(job, { recursive: true, force: true });
  }
  return Object.fromEntries(Object.entries(timings).map(([k, v]) => [k, stats(v)]));
}

async function engine({ directory, store, bot, knowledge }: Fixture) {
  const { Dream } = await import('../../server/memory/index.ts');
  const timings: { pass: number[]; undo: number[] } = { pass: [], undo: [] };
  for (let round = 0; round < ROUNDS; round++) {
    const history = Array.from({ length: 4 }, (_, i) => ({
      id: round * 10 + i + 1,
      model: [{ role: 'user', content: `Round ${round} fact ${i}.` }],
    }));
    const targets = knowledge
      .records()
      .filter((n) => n.status === 'active' && n.title.startsWith('Note '))
      .slice(round * 2, round * 2 + 2);
    const dream = new Dream(store, knowledge, {
      entries: async (_id, query, limit) => ({
        items: (query.order === 'descending' ? [...history].reverse() : history)
          .filter((e) => query.minEntryId === undefined || e.id >= (query.minEntryId as number))
          .slice(0, limit) as unknown as PiEntry[],
      }),
      generate: async () =>
        JSON.stringify({
          notes: [
            ...targets.map((n, i) => ({
              id: n.id,
              expectedRevision: n.revision,
              title: n.title,
              body: `Updated in round ${round}.`,
              sources: [i],
            })),
            { title: `Created ${round}-a`, body: 'A new fact.', sources: [2] },
            { title: `Created ${round}-b`, body: 'Another new fact.', sources: [3] },
          ],
          reason: 'Spike.',
        }),
    });
    let t = performance.now();
    const job = (await dream.wait(dream.start({ chatId: 'a', requestId: `s42-${round}` }).id))!;
    timings.pass.push(performance.now() - t);
    if (job.status !== 'completed')
      throw new Error(
        `pass ended ${job.status}: ${JSON.stringify(job.report.failure ?? job.verifier)}`,
      );
    t = performance.now();
    dream.undo(job.id);
    timings.undo.push(performance.now() - t);
    await dream.close();
  }
  return Object.fromEntries(Object.entries(timings).map(([k, v]) => [k, stats(v)]));
}

const fixture = seed();
try {
  const result = {
    notes: fixture.knowledge.records().length,
    rounds: ROUNDS,
    primitivesMs: primitives(fixture),
    ...(ENGINE ? { engineMs: await engine(fixture) } : {}),
  };
  console.log(JSON.stringify(result, null, 2));
} finally {
  fixture.store.close();
  rmSync(fixture.directory, { recursive: true, force: true });
}
