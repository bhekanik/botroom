import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createHost, DEFAULTS } from '../../ops/release/host.ts';
import { buildManifest, shipsInRelease, verifyAgainst } from '../../ops/release/manifest.ts';
import { diffDatabase, judge } from '../../ops/release/rehearsal.ts';
import { fake } from '../support/fake.ts';
import type { Manifest } from '../../ops/release/manifest.ts';
import type {
  ConversationRecord,
  FetchOutage,
  Host,
  ReplayRecord,
  Run,
  StepName,
} from '../../ops/release/run.ts';

const scratch = () =>
  mkdtempSync(join(process.env.BOTROOM_TEST_TMPDIR || tmpdir(), 'release-pipeline-'));

function database(path: string, sql: string) {
  const db = new DatabaseSync(path);
  db.exec(sql);
  db.close();
  return path;
}

test('a release ships tracked source but never hidden paths at any depth, evidence or the stale manifest', () => {
  for (const path of [
    'server.mjs',
    'docs/job-search.md',
    'web/src/App.tsx',
    'ops/release/manifest.ts',
  ])
    assert.equal(shipsInRelease(path), true, path);
  for (const path of [
    '.gitignore',
    '.github/pull_request_template.md',
    'web/.vite/cache',
    'docs/.hidden/x.md',
    'evidence/releases/x.json',
    'release-manifest.json',
    'web/dist/index.html',
  ])
    assert.equal(shipsInRelease(path), false, path);
});

test('a manifest describes the payload exactly, and verification catches a missing, changed or extra file', () => {
  const root = scratch();
  try {
    const app = join(root, 'app');
    mkdirSync(join(app, 'web', 'dist'), { recursive: true });
    writeFileSync(join(app, 'server.mjs'), 'export {}\n');
    writeFileSync(join(app, 'web', 'dist', 'index.html'), '<div id="root"></div>');
    symlinkSync('/nonexistent/node_modules', join(app, 'node_modules'));
    const manifest = buildManifest(app, {
      gitCommit: 'c'.repeat(40),
      gitTree: 't'.repeat(40),
      baseDigest: 'base',
    });
    assert.deepEqual(Object.keys(manifest.files), ['server.mjs', 'web/dist/index.html']);
    assert.equal(manifest.bytes, 'export {}\n'.length + '<div id="root"></div>'.length);
    assert.deepEqual(verifyAgainst(app, manifest), []);

    writeFileSync(join(app, 'server.mjs'), 'changed');
    writeFileSync(join(app, 'stray.txt'), 'x');
    rmSync(join(app, 'web', 'dist', 'index.html'));
    assert.deepEqual(verifyAgainst(app, manifest).sort(), [
      'changed server.mjs',
      'extra stray.txt',
      'missing web/dist/index.html',
    ]);
    assert.deepEqual(
      verifyAgainst(join(root, 'app'), {
        ...manifest,
        files: {},
        digest: 'nope',
        status: fake<Manifest['status']>({ gitCommit: 'other', gitTree: manifest.gitTree }),
      }).filter((p) => !p.startsWith('extra')),
      ['digest does not match the file map', 'gitCommit disagrees with status.gitCommit'],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a symbolic link inside the payload is refused rather than shipped unhashed', () => {
  const root = scratch();
  try {
    mkdirSync(join(root, 'docs'));
    symlinkSync('/etc/passwd', join(root, 'docs', 'link'));
    assert.throws(
      () => buildManifest(root, { gitCommit: 'c', gitTree: 't', baseDigest: 'b' }),
      /symbolic link: docs\/link/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function snapshots(
  root: string,
  { before, first, second = first }: { before: string; first: string; second?: string },
) {
  const paths = {
    before: database(join(root, 'before.sqlite'), before),
    first: database(join(root, 'first.sqlite'), first),
    second: database(join(root, 'second.sqlite'), second),
  };
  return {
    start1: diffDatabase(paths.before, paths.first),
    start2: diffDatabase(paths.first, paths.second),
  };
}
const same = (root: string) => {
  const p = database(
    join(root, `same-${Math.random()}.sqlite`),
    'CREATE TABLE k(x); INSERT INTO k VALUES (1);',
  );
  return { start1: diffDatabase(p, p), start2: diffDatabase(p, p) };
};

test('additive changes pass: new tables, columns, indexes and rows, with existing rows untouched', () => {
  const root = scratch();
  try {
    const app = snapshots(root, {
      before:
        "CREATE TABLE notes(id INTEGER PRIMARY KEY, body TEXT); INSERT INTO notes VALUES (1,'a'),(2,'b'); CREATE TABLE native_skill_versions(id TEXT, version TEXT);",
      first:
        "CREATE TABLE notes(id INTEGER PRIMARY KEY, body TEXT, labels TEXT); INSERT INTO notes VALUES (1,'a',NULL),(2,'b',NULL); CREATE INDEX notes_body ON notes(body);" +
        "CREATE TABLE native_skill_versions(id TEXT, version TEXT); INSERT INTO native_skill_versions VALUES ('job-search','1.0.0'); CREATE TABLE egress_audit(id); INSERT INTO egress_audit VALUES (1);",
    });
    const verdict = judge({ app, pi: same(root), access: same(root) });
    assert.equal(verdict.verdict, 'pass', verdict.reasons.join('\n'));
    assert.equal(verdict.schemaChanged, true);
    assert.deepEqual(app.start1.newColumns, { notes: ['labels'] });
    assert.deepEqual(app.start1.rows, {
      native_skill_versions: { added: 1, removed: 0 },
      egress_audit: { added: 1, removed: 0 },
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('rewriting or deleting an existing row, or a duplicate of one, holds the release', () => {
  const root = scratch();
  try {
    const app = snapshots(root, {
      before:
        "CREATE TABLE notes(id INTEGER, body TEXT); INSERT INTO notes VALUES (1,'a'),(1,'a'),(2,'b');",
      first:
        "CREATE TABLE notes(id INTEGER, body TEXT); INSERT INTO notes VALUES (1,'a'),(2,'B'),(3,'c');",
    });
    assert.deepEqual(app.start1.rows, { notes: { added: 2, removed: 2 } });
    const verdict = judge({ app, pi: same(root), access: same(root) });
    assert.equal(verdict.verdict, 'hold');
    assert.deepEqual(verdict.reasons, ['app.notes: start 1 changed or deleted 2 existing rows']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('startup TTL sweeps of run_given_addresses and run_door_hosts do not hold the release', () => {
  const root = scratch();
  try {
    const app = snapshots(root, {
      before:
        "CREATE TABLE run_given_addresses(rootRunId TEXT, kind TEXT, value TEXT, origin TEXT, created INTEGER); INSERT INTO run_given_addresses VALUES ('r1','address','https://example.com','owner',1);" +
        "CREATE TABLE run_door_hosts(rootRunId TEXT, host TEXT, created INTEGER); INSERT INTO run_door_hosts VALUES ('r1','example.com',1);",
      first:
        'CREATE TABLE run_given_addresses(rootRunId TEXT, kind TEXT, value TEXT, origin TEXT, created INTEGER);' +
        'CREATE TABLE run_door_hosts(rootRunId TEXT, host TEXT, created INTEGER);',
    });
    const verdict = judge({ app, pi: same(root), access: same(root) });
    assert.deepEqual(verdict.reasons, []);
    assert.equal(verdict.verdict, 'pass');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a raised stored version counts as a schema change even when every table and index stays the same', () => {
  const root = scratch();
  try {
    const pi = snapshots(root, {
      before:
        'CREATE TABLE durable_schema(singleton INTEGER PRIMARY KEY, version INTEGER); INSERT INTO durable_schema VALUES (1,2);' +
        'CREATE TABLE tasks(id INTEGER PRIMARY KEY, kind TEXT); INSERT INTO tasks VALUES (1,\'"pi.tool"\');',
      first:
        'CREATE TABLE durable_schema(singleton INTEGER PRIMARY KEY, version INTEGER); INSERT INTO durable_schema VALUES (1,3);' +
        "CREATE TABLE tasks(id INTEGER PRIMARY KEY, kind TEXT); INSERT INTO tasks VALUES (1,'pi.tool');",
    });
    const verdict = judge({ app: same(root), pi, access: same(root) });
    assert.equal(verdict.schemaChanged, true);
    assert.equal(verdict.verdict, 'hold');
    assert.deepEqual(verdict.reasons, [
      'pi.durable_schema: start 1 changed or deleted 1 existing rows',
      'pi.tasks: start 1 changed or deleted 1 existing rows',
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a removed table or column holds the release, and so does a start that is not idempotent', () => {
  const root = scratch();
  try {
    const app = snapshots(root, {
      before: 'CREATE TABLE keep(a, b); CREATE TABLE gone(x);',
      first: 'CREATE TABLE keep(a);',
      second: 'CREATE TABLE keep(a); INSERT INTO keep VALUES (1);',
    });
    const verdict = judge({ app, pi: same(root), access: same(root) });
    assert.equal(verdict.verdict, 'hold');
    assert.deepEqual(verdict.reasons, [
      'app: start 1 removed tables gone',
      'app.keep: start 1 removed columns b',
      'app.keep: start 2 changed rows again (1 added, 0 changed or deleted)',
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const computerState = (over: Record<string, unknown> = {}, root = 5_000, spentMs = 900) =>
  JSON.stringify({
    spentMs,
    computers: [
      { id: 'a', state: 'paused', problem: null },
      {
        id: 'b',
        state: 'running',
        rootId: 'r',
        activeSince: 1_000,
        unbilledMs: 100,
        billed: 4,
        problem: null,
        ...over,
      },
    ],
    roots: { r: { usedMs: root, cancelled: false } },
    homeDeletes: [],
  });
const computersDb = (data: string, usage = 1) =>
  `CREATE TABLE botroom_computers_state(id INTEGER PRIMARY KEY, version INTEGER, data TEXT); INSERT INTO botroom_computers_state VALUES (1,3,'${data}');
   CREATE TABLE cost_events(id TEXT); INSERT INTO cost_events VALUES ${Array.from({ length: usage }, (_, n) => `('u${n}')`).join(',')};`;
const computersVerdict = (before: string, first: string, second = first) => {
  const root = scratch();
  try {
    return judge({
      app: snapshots(root, { before, first, second }),
      pi: same(root),
      access: same(root),
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

test('the running time of a bot computer does not hold a release (D-1133)', () => {
  const verdict = computersVerdict(
    computersDb(computerState()),
    computersDb(computerState({ activeSince: 9_000, unbilledMs: 20, billed: 5 }, 13_000, 8_900), 2),
    computersDb(computerState({ activeSince: 9_900, unbilledMs: 0, billed: 6 }, 13_900, 9_800), 3),
  );
  assert.deepEqual(verdict.reasons, []);
  assert.equal(verdict.verdict, 'pass');
});

test('any other change to a bot computer still holds a release and names the field', () => {
  const base = computersDb(computerState());
  for (const [over, field] of [
    [{ problem: 'host_offline' }, 'computers.problem'],
    [{ state: 'error' }, 'computers.state'],
    [{ lease: { jobId: 'j' } }, 'computers.lease'],
    [{ activeSince: null }, 'computers.activeSince'],
    [{ billed: 3 }, 'computers.billed'],
  ] as const)
    assert.deepEqual(computersVerdict(base, computersDb(computerState(over))).reasons, [
      `app.botroom_computers_state: start 1 changed or deleted 1 existing rows (${field})`,
    ]);
  const paused = computersDb(computerState({ state: 'paused', activeSince: null }));
  assert.equal(
    computersVerdict(
      paused,
      computersDb(computerState({ state: 'paused', activeSince: null, unbilledMs: 900 })),
    ).verdict,
    'hold',
    'a paused computer gains no time',
  );
  assert.equal(
    computersVerdict(base, base.replace('VALUES (1,3,', 'VALUES (1,4,')).verdict,
    'hold',
    'another column',
  );
  const twice = computersVerdict(
    base,
    base,
    computersDb(computerState({ activeSince: 9_000, unbilledMs: 20, billed: 5 }), 3),
  );
  assert.deepEqual(
    twice.reasons,
    ['app.cost_events: start 2 changed rows again (2 added, 0 changed or deleted)'],
    'more usage rows than billed steps',
  );
});

test('rebuilding a full-text index with the same content does not hold a release; changing what it indexes does', () => {
  const root = scratch();
  try {
    const fts =
      "CREATE TABLE notes(id INTEGER PRIMARY KEY, body TEXT); INSERT INTO notes VALUES (1,'alpha beta'),(2,'gamma');" +
      'CREATE VIRTUAL TABLE notes_fts USING fts5(ref UNINDEXED, body); INSERT INTO notes_fts SELECT id, body FROM notes;';
    const rebuild = 'DELETE FROM notes_fts; INSERT INTO notes_fts SELECT id, body FROM notes;';
    mkdirSync(join(root, 'rebuilt'));
    mkdirSync(join(root, 'changed'));
    const rebuilt = snapshots(join(root, 'rebuilt'), {
      before: fts,
      first: fts + rebuild,
      second: fts + rebuild + rebuild,
    });
    assert.ok(Object.keys(rebuilt.start2.rows).length === 0, JSON.stringify(rebuilt.start2.rows));
    assert.equal(judge({ app: rebuilt, pi: same(root), access: same(root) }).verdict, 'pass');

    const changed = snapshots(join(root, 'changed'), {
      before: fts,
      first: fts + "UPDATE notes_fts SET body='delta' WHERE ref=2;",
    });
    const verdict = judge({ app: changed, pi: same(root), access: same(root) });
    assert.equal(verdict.verdict, 'hold');
    assert.ok(
      verdict.reasons.some((r) => r.startsWith('app.notes_fts: ')),
      verdict.reasons.join('\n'),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

type FakeHostOptions = {
  sha?: string;
  live?: string;
  liveDir?: string;
  fail?: Partial<Record<StepName, boolean>>;
  hold?: boolean;
  schemaChanged?: boolean;
  waits?: number;
  paused?: boolean;
  approved?: boolean | ((sha: string, rehearsal: string | null) => boolean);
  lockBusy?: boolean;
  runs?: Map<string | null, Run>;
  current?: string | null;
  changed?: string[];
  journeys?: string;
  now?: () => string;
  free?: number;
  cancels?: Set<string>;
  sweepFails?: boolean;
  fetchFails?: boolean;
  outage?: FetchOutage | null;
  delivered?: number;
  replay?: ReplayRecord;
  conversation?: ConversationRecord;
};
type FakeHost = Host & {
  calls: string[];
  notices: [string, string][];
  runs: Map<string | null, Run>;
  cancels: Set<string>;
  swept: [string, string | null][];
  logs: string[];
  state: {
    live: string;
    liveDir: string;
    current: string | null;
    fetchFails: boolean;
    outage: FetchOutage | null;
    delivered: number;
  };
};
function fakeHost({
  sha = 'a'.repeat(40),
  live = 'b'.repeat(40),
  liveDir = '/rel/old/app',
  fail = {},
  hold = false,
  schemaChanged = false,
  waits = 0,
  paused = false,
  approved = false,
  lockBusy = false,
  runs = new Map(),
  current = null,
  changed = ['server.mjs'],
  journeys = 'done',
  now = () => 'now',
  free = 29 * 1024 ** 3,
  cancels = new Set(),
  sweepFails = false,
  fetchFails = false,
  outage = null,
  delivered = 1,
  replay = {
    cases: [
      { id: 'AU-17', verdict: 'passed', quarantined: false },
      { id: 'AU-36', verdict: 'passed', quarantined: false },
    ],
    blocking: [],
    referenceTask: { cards: 0, messages: 2, attentionMs: 0, metTargets: true },
  },
  conversation = { status: 'passed', seconds: 41, steps: 13, cleanup: [] },
}: FakeHostOptions = {}) {
  const calls: string[] = [],
    notices: [string, string][] = [],
    swept: [string, string | null][] = [],
    logs: string[] = [];
  let waiting = waits;
  const host: FakeHost = fake<FakeHost>({
    calls,
    notices,
    runs,
    cancels,
    swept,
    logs,
    state: { live, liveDir, current, fetchFails, outage, delivered },
    paused: async () => paused,
    lock: (async () => (lockBusy ? null : async () => calls.push('unlock'))) as Host['lock'],
    fetchMain: async () => {
      if (host.state.fetchFails)
        throw new Error('git fetch failed: git@github.com: Permission denied (publickey).');
      return sha;
    },
    fetchOutage: async () => structuredClone(host.state.outage),
    saveFetchOutage: async (next) => {
      host.state.outage = structuredClone(next);
    },
    liveCommit: async () => host.state.live,
    liveDir: async () => host.state.liveDir,
    loadRun: async (s) => (runs.has(s) ? structuredClone(runs.get(s)!) : null),
    saveRun: async (run, { current = true } = {}) => {
      runs.set(run.sha, structuredClone(run));
      if (current) host.state.current = run.sha;
    },
    currentRun: async () =>
      runs.has(host.state.current) ? structuredClone(runs.get(host.state.current)!) : null,
    approved: async (s, rehearsal) =>
      typeof approved === 'function' ? approved(s, rehearsal) : approved,
    requestCancel: async (s) => {
      cancels.add(s);
    },
    cancelRequested: async (s) => cancels.has(s),
    freeBytes: async () => free,
    now,
    log: (s, line) => logs.push(line),
    sweep: async (s, stage) => {
      swept.push([s, stage]);
      if (sweepFails) throw new Error('disk is read-only');
      return sweepFails ? [] : ['/ci/work/old'];
    },
    changedPaths: async () => changed,
    notify: async (state, s) => {
      notices.push([state, s]);
      return host.state.delivered;
    },
    rollback: async (run) => {
      calls.push('rollback');
      host.state.liveDir = run.steps.activate!.previous!;
      return { restored: run.steps.activate!.previous };
    },
  });
  const { StepFailed, StepWaiting } = PIPELINE;
  for (const step of PIPELINE.STEPS) {
    (host as Record<StepName, (run: Run) => unknown>)[step] = async (run: Run) => {
      calls.push(step);
      if (fail[step]) throw new StepFailed(step, `${step} broke`);
      if (step === 'e2e' && journeys !== 'done')
        throw new StepWaiting('e2e', `journeys are ${journeys}`, { limitMs: 3 * 3600_000 });
      if (step === 'replay') return { replay };
      if (step === 'conversation') return { conversation };
      if (step === 'rehearsal')
        return {
          base: host.state.liveDir,
          verdict: hold ? 'hold' : 'pass',
          schemaChanged,
          reasons: hold ? ['app.notes: start 1 changed or deleted 1 existing rows'] : [],
        };
      if (step === 'activate') {
        if (waiting > 0) {
          waiting--;
          throw new StepWaiting('activate', 'busy');
        }
        const previous = host.state.liveDir;
        host.state.liveDir = '/rel/new/app';
        host.state.live = run.sha;
        return { previous };
      }
      return {};
    };
  }
  return host;
}
const PIPELINE = await import('../../ops/release/pipeline.ts');

test('a new commit on main runs every step in order and goes live, and an unchanged main does nothing', async () => {
  const host = fakeHost();
  assert.deepEqual(await PIPELINE.tick(host), { state: 'live', sha: 'a'.repeat(40) });
  assert.deepEqual(host.calls, [...PIPELINE.STEPS, 'unlock']);
  assert.deepEqual(host.notices, []);
  const again = fakeHost({ live: 'a'.repeat(40), runs: host.runs });
  assert.equal((await PIPELINE.tick(again)).state, 'live');
  assert.deepEqual(again.calls, ['unlock']);
  assert.equal((await PIPELINE.tick(fakeHost({ live: 'a'.repeat(40) }))).state, 'up-to-date');
});

test('a replay case that now ends differently fails the release by name and the record keeps every case', async () => {
  const record: ReplayRecord = {
    cases: [
      { id: 'AU-17', verdict: 'regressed', quarantined: false, reason: 'now ends differently' },
      { id: 'AU-36', verdict: 'passed', quarantined: false },
    ],
    blocking: ['AU-17'],
  };
  const host = fakeHost();
  host.replay = async () => {
    host.calls.push('replay');
    throw new PIPELINE.StepFailed('replay', PIPELINE.replayFailure(record), { replay: record });
  };
  const result = await PIPELINE.tick(host);
  assert.equal(result.state, 'failed');
  assert.equal(result.step, 'replay');
  assert.match(result.message!, /now end differently: AU-17/);
  assert.ok(!host.calls.includes('suite'), 'nothing after the gate runs');
  assert.deepEqual(PIPELINE.replayOf(host.runs.get('a'.repeat(40))!), record);
});

test('the replay script output is read strictly, so unreadable output never passes the gate', () => {
  const report = {
    cases: [
      { id: 'AU-17', verdict: 'needs-re-record', quarantined: false, reason: 'prompt changed' },
      { id: 'AU-18', verdict: 'regressed', quarantined: true, reason: 'flaky' },
      { id: 'AU-36', verdict: 'passed', quarantined: false },
    ],
    blocking: [{ id: 'AU-17' }],
    referenceTask: { cards: 0, messages: 2, attentionMs: 0, metTargets: true },
  };
  const parsed = PIPELINE.parseReplay(
    `(node:1) ExperimentalWarning: SQLite\n${JSON.stringify({ replay: report })}\n`,
  );
  assert.deepEqual(parsed.blocking, ['AU-17']);
  assert.equal(parsed.referenceTask?.metTargets, true);
  assert.equal(
    PIPELINE.replayFailure(parsed),
    'recordings that no longer match the candidate: AU-17 (re-record with npm run evals:record -- AU-17)',
    'a quarantined case is not named as a failure',
  );
  for (const bad of [
    '',
    'AssertionError: replay drifted',
    '{"replay":{"cases":[],"blocking":[]}}',
    '{"replay": nope',
    JSON.stringify({ replay: { ...report, blocking: [] } }),
    JSON.stringify({
      replay: { ...report, cases: [{ id: 'AU-17', verdict: 'maybe', quarantined: false }] },
    }),
    JSON.stringify({ replay: { ...report, referenceTask: { cards: -1 } } }),
  ])
    assert.throws(() => PIPELINE.parseReplay(bad), /replay script/, bad);
});

test('the release host requires replay to exit zero and keeps the parsed report on failure', async (t) => {
  const root = scratch();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = { ...DEFAULTS, ciRoot: root };
  const run = fake<Run>({ sha: 'd'.repeat(40), steps: { stage: { id: 'staged' } } });
  const replay = (
    code: number,
    report: { cases: ReplayRecord['cases']; blocking: { id: string }[] },
  ) =>
    createHost(config, {
      ciExec: async (cmd, args) => {
        if (cmd === 'chown') return { code: 0, out: '' };
        assert.deepEqual(args, ['scripts/eval/replay-gate.ts']);
        return { code, out: JSON.stringify({ replay: report }) };
      },
    }).replay(run);
  const cases: ReplayRecord['cases'] = [{ id: 'AU-36', verdict: 'passed', quarantined: false }];
  const passing = { cases, blocking: [] };
  assert.deepEqual(await replay(0, passing), { replay: passing });
  await assert.rejects(replay(1, passing), {
    step: 'replay',
    message: /exited with code 1/,
    detail: { replay: passing },
  });
  const blocking = {
    cases: [...cases, { id: 'AU-17', verdict: 'regressed', quarantined: false }],
    blocking: [{ id: 'AU-17' }],
  } satisfies Parameters<typeof replay>[1];
  await assert.rejects(replay(1, blocking), {
    step: 'replay',
    message: /exited with code 1.*now end differently: AU-17/,
    detail: { replay: { ...blocking, blocking: ['AU-17'] } },
  });
  const allMissing = {
    cases: [{ id: 'AU-36', verdict: 'not-recorded', quarantined: false }] as ReplayRecord['cases'],
    blocking: [],
  };
  await assert.rejects(replay(0, allMissing), {
    step: 'replay',
    message: /no recorded conversations were replayed/,
    detail: { replay: allMissing },
  });
});

test('paused, or another releaser holding the lock, means nothing runs; run-now ignores the pause', async () => {
  assert.deepEqual(await PIPELINE.tick(fakeHost({ paused: true })), { state: 'paused' });
  assert.deepEqual(await PIPELINE.tick(fakeHost({ lockBusy: true })), { state: 'busy' });
  assert.equal(
    (await PIPELINE.tick(fakeHost({ paused: true }), { ignorePause: true })).state,
    'live',
  );
});

test('a gate failing before the switch leaves the live release alone, tells the owner, and is not retried every tick', async () => {
  const host = fakeHost({ fail: { suite: true } });
  const result = await PIPELINE.tick(host);
  assert.deepEqual([result.state, result.step], ['failed', 'suite']);
  assert.deepEqual(host.calls, [
    'source',
    'e2e-start',
    'checks',
    'stage',
    'replay',
    'suite',
    'unlock',
  ]);
  assert.equal(host.state.liveDir, '/rel/old/app');
  assert.deepEqual(host.notices, [['failed', 'a'.repeat(40)]]);
  const next = fakeHost({ runs: host.runs });
  assert.equal((await PIPELINE.tick(next)).state, 'failed');
  assert.deepEqual(next.calls, ['unlock']);
});

test('a rehearsal that rewrites data holds until approved, then resumes at the journeys and activation', async () => {
  const host = fakeHost({ hold: true });
  const held = await PIPELINE.tick(host);
  assert.deepEqual([held.state, held.step], ['held', 'rehearsal']);
  assert.deepEqual(host.notices, [['held', 'a'.repeat(40)]]);
  assert.equal(host.state.liveDir, '/rel/old/app');
  assert.equal((await PIPELINE.tick(fakeHost({ hold: true, runs: host.runs }))).state, 'held');
  const otherCommit = fakeHost({
    hold: true,
    approved: (sha) => sha === 'c'.repeat(40),
    runs: host.runs,
  });
  assert.equal(
    (await PIPELINE.tick(otherCommit)).state,
    'held',
    'an approval covers only the commit it names',
  );
  assert.equal(host.runs.get('a'.repeat(40))!.steps.rehearsal!.approvedBy, undefined);
  const approved = fakeHost({
    hold: true,
    approved: (sha) => sha === 'a'.repeat(40),
    runs: host.runs,
  });
  assert.equal((await PIPELINE.tick(approved)).state, 'live');
  assert.deepEqual(approved.calls, [
    'e2e',
    'activate',
    'smoke',
    'health',
    'conversation',
    'record',
    'unlock',
  ]);
  const evidence = PIPELINE.evidenceOf(approved.runs.get('a'.repeat(40))!, 'then');
  assert.equal(evidence.approved, true);
  assert.equal(evidence.steps.rehearsal!.approvedBy, 'botroom-release approve');
});

test('an approval covers only the rehearsal it approved: a re-rehearsal that holds again waits for a new approval', async () => {
  const sha = 'a'.repeat(40);
  const host = fakeHost({ hold: true });
  await PIPELINE.tick(host);
  const first = PIPELINE.rehearsalId(host.runs.get(sha)!);
  const approvalOf = (id: string | null) => (s: string, rehearsal: string | null) =>
    s === sha && rehearsal === id;
  const moved = fakeHost({
    hold: true,
    liveDir: '/rel/someone-else/app',
    approved: approvalOf(first),
    runs: host.runs,
    current: host.state.current,
  });
  const again = await PIPELINE.tick(moved);
  assert.deepEqual([again.state, again.step], ['held', 'rehearsal']);
  assert.deepEqual(moved.calls, ['e2e', 'rehearsal', 'unlock']);
  assert.equal(
    moved.state.live,
    'b'.repeat(40),
    'the new hold does not go live on the old approval',
  );
  const second = PIPELINE.rehearsalId(moved.runs.get(sha)!);
  assert.notEqual(second, first);
  const stale = fakeHost({
    hold: true,
    liveDir: '/rel/someone-else/app',
    approved: approvalOf(first),
    runs: moved.runs,
    current: moved.state.current,
  });
  assert.equal((await PIPELINE.tick(stale)).state, 'held');
  assert.deepEqual(stale.calls, ['unlock']);
  const approved = fakeHost({
    hold: true,
    liveDir: '/rel/someone-else/app',
    approved: approvalOf(second),
    runs: moved.runs,
    current: moved.state.current,
  });
  assert.deepEqual(await PIPELINE.tick(approved), { state: 'live', sha });
  assert.deepEqual(approved.calls, [
    'activate',
    'smoke',
    'health',
    'conversation',
    'record',
    'unlock',
  ]);
});

test('botroom-release approve records the rehearsal it approved, and the host accepts only that rehearsal', async () => {
  const { execFileSync } = await import('node:child_process');
  const root = scratch();
  try {
    const sha = 'a'.repeat(40);
    const config = {
      ...DEFAULTS,
      stateDir: join(root, 'state'),
      configDir: join(root, 'config'),
      origins: ['https://botroom.test'],
    };
    const run = fake<Run>({
      sha,
      state: 'held',
      heldAt: 'rehearsal',
      steps: {
        rehearsal: {
          done: true,
          verdict: 'hold',
          base: '/rel/old/app',
          at: '2026-11-19T08:00:00.000Z',
        },
      },
    });
    mkdirSync(join(config.stateDir, 'runs', sha.slice(0, 12)), { recursive: true });
    writeFileSync(join(config.stateDir, 'runs', sha.slice(0, 12), 'run.json'), JSON.stringify(run));
    writeFileSync(join(config.stateDir, 'status.json'), JSON.stringify({ sha }));
    writeFileSync(join(root, 'release.json'), JSON.stringify(config));
    execFileSync(process.execPath, ['ops/release/botroom-release.mjs', 'approve', sha], {
      env: { ...process.env, BOTROOM_RELEASE_CONFIG: join(root, 'release.json') },
    });
    const host = createHost(config);
    assert.equal(host.approved(sha, PIPELINE.rehearsalId(run)), true);
    assert.equal(
      host.approved(
        sha,
        PIPELINE.rehearsalId(
          fake<Run>({ steps: { rehearsal: { ...run.steps.rehearsal, base: '/rel/new/app' } } }),
        ),
      ),
      false,
    );
    assert.equal(host.approved('c'.repeat(40), PIPELINE.rehearsalId(run)), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a cancel sent while a tick holds the lock stops that run before its next step, never after the switch started', async () => {
  const sha = 'a'.repeat(40);
  const host = fakeHost({ hold: true });
  await PIPELINE.tick(host);
  const busy = fakeHost({ lockBusy: true, runs: host.runs, current: host.state.current });
  assert.deepEqual(await PIPELINE.cancel(busy, sha), { state: 'requested', sha });
  assert.equal(host.runs.get(sha)!.state, 'held');
  const approved = fakeHost({
    hold: true,
    approved: true,
    runs: host.runs,
    current: host.state.current,
    cancels: busy.cancels,
  });
  assert.equal((await PIPELINE.tick(approved)).state, 'cancelled');
  assert.deepEqual(approved.calls, ['unlock']);
  assert.equal(approved.state.liveDir, '/rel/old/app');

  const crashed = fakeHost();
  await PIPELINE.tick(crashed, { stopBefore: 'smoke' });
  const started = fakeHost({ runs: crashed.runs, current: crashed.state.current });
  assert.match((await PIPELINE.cancel(started, sha)).refused!, /started to switch/);
  started.cancels.add(sha);
  assert.equal((await PIPELINE.tick(started)).state, 'live');
  assert.match((await PIPELINE.cancel(started, sha)).refused!, /live/);
  assert.match((await PIPELINE.cancel(fakeHost(), 'f'.repeat(40))).refused!, /No run/);
  const failed = fakeHost({ fail: { suite: true } });
  await PIPELINE.tick(failed);
  assert.match((await PIPELINE.cancel(failed, sha)).refused!, /already ended: failed/);
});

test('a busy bot makes activation wait for a later tick instead of interrupting it', async () => {
  const host = fakeHost({ waits: 1 });
  assert.deepEqual(await PIPELINE.tick(host), {
    state: 'waiting',
    sha: 'a'.repeat(40),
    step: 'activate',
    message: 'busy',
  });
  assert.equal(host.state.liveDir, '/rel/old/app');
  const later = fakeHost({ runs: host.runs });
  assert.equal((await PIPELINE.tick(later)).state, 'live');
  const live = later.runs.get('a'.repeat(40))!;
  assert.equal(live.message, undefined);
  assert.equal(PIPELINE.statusLines(live)[0], `${'a'.repeat(12)} live`);
  assert.deepEqual(later.calls, [
    'activate',
    'smoke',
    'health',
    'conversation',
    'record',
    'unlock',
  ]);
});

test('a failed smoke or health check rolls back when the schema did not change', async () => {
  for (const step of ['smoke', 'health']) {
    const host = fakeHost({ fail: { [step]: true } });
    const result = await PIPELINE.tick(host);
    assert.deepEqual([result.state, result.step], ['rolled-back', step]);
    assert.equal(host.state.liveDir, '/rel/old/app');
    assert.deepEqual(host.notices, [['rolled-back', 'a'.repeat(40)]]);
  }
});

test('after a schema change a failed check does not roll back: an older reader could misread the newer state', async () => {
  const host = fakeHost({ fail: { health: true }, schemaChanged: true });
  const result = await PIPELINE.tick(host);
  assert.equal(result.state, 'unhealthy');
  assert.match(result.message!, /schema changed, so not rolled back/);
  assert.ok(!host.calls.includes('rollback'));
  assert.equal(host.state.liveDir, '/rel/new/app');
  assert.deepEqual(host.notices, [['held', 'a'.repeat(40)]]);
});

test('a crash after the switch resumes with smoke and health instead of calling the commit live unchecked', async () => {
  const host = fakeHost();
  const sha = 'a'.repeat(40);
  host.runs.set(
    sha,
    fake<Run>({
      sha,
      state: 'running',
      steps: Object.fromEntries(
        ['source', 'e2e-start', 'checks', 'stage', 'replay', 'suite']
          .map((s): [string, object] => [s, { done: true }])
          .concat([
            ['rehearsal', { done: true, base: '/rel/old/app' }],
            ['e2e', { done: true }],
            ['activate', { started: 'then', previous: '/rel/old/app' }],
          ]),
      ),
    }),
  );
  host.state.live = sha;
  host.state.liveDir = '/rel/new/app';
  assert.equal((await PIPELINE.tick(host)).state, 'live');
  assert.deepEqual(host.calls, ['smoke', 'health', 'conversation', 'record', 'unlock']);
});

test('scope: only docs and unshipped paths skip the release; anything else, or an unknown diff, releases', () => {
  assert.equal(
    PIPELINE.scopeFor([
      'docs/a.md',
      '.github/workflows/x.yml',
      'evidence/r.json',
      'web/.gitignore',
    ]),
    'verify',
  );
  assert.equal(PIPELINE.scopeFor([]), 'verify');
  assert.equal(PIPELINE.scopeFor(['docs/a.md', 'server.mjs']), 'release');
  assert.equal(PIPELINE.scopeFor(['AGENTS.md']), 'release');
  assert.equal(PIPELINE.scopeFor(['test/x.test.mjs']), 'release');
  assert.equal(PIPELINE.scopeFor(null), 'release');
});

test('the switch waits for the journeys, and a machine that never reports fails the run after the limit', async () => {
  let clock = Date.parse('2026-11-11T12:00:00Z');
  const now = () => new Date(clock).toISOString();
  const host = fakeHost({ journeys: 'running', now });
  assert.deepEqual(await PIPELINE.tick(host), {
    state: 'waiting',
    sha: 'a'.repeat(40),
    step: 'e2e',
    message: 'journeys are running',
  });
  assert.ok(!host.calls.includes('activate'));
  clock += 2 * 3600_000;
  assert.equal(
    (await PIPELINE.tick(fakeHost({ journeys: 'running', now, runs: host.runs }))).state,
    'waiting',
  );
  clock += 2 * 3600_000;
  const late = fakeHost({ journeys: 'running', now, runs: host.runs });
  const result = await PIPELINE.tick(late);
  assert.deepEqual([result.state, result.step], ['failed', 'e2e']);
  assert.match(result.message!, /gave up after 240 minutes/);
  assert.deepEqual(late.notices, [['failed', 'a'.repeat(40)]]);
  assert.equal(late.state.liveDir, '/rel/old/app');
});

test('the release can pick up an exact journey verdict in the same tick without asking to start another run', async () => {
  for (const failed of [0, 1]) {
    const host = fakeHost({ now: () => new Date().toISOString() });
    const stateDir = scratch();
    const sha = 'a'.repeat(40);
    const look: string[] = [];
    const release = createHost(
      { ...DEFAULTS, stateDir, journeys: { target: 'runner' } },
      {
        journeySleep: async () => {},
        journeyExec: async (_cmd, args) => {
          look.push(args.at(-1)!);
          const answer =
            look.length === 1
              ? { sha, state: 'running' }
              : { sha, state: 'done', ok: failed === 0, passed: 1, failed, phonePassed: 1 };
          return { code: 0, out: JSON.stringify(answer) };
        },
      },
    );
    host.e2e = release.e2e;
    try {
      const result = await PIPELINE.tick(host);
      assert.deepEqual(look, [`want ${sha}`, `status ${sha}`]);
      if (failed) {
        assert.deepEqual([result.state, result.step], ['failed', 'e2e']);
        assert.equal(host.state.liveDir, '/rel/old/app');
      } else {
        assert.equal(result.state, 'live');
        assert.equal(host.state.live, sha);
      }
    } finally {
      rmSync(stateDir, { recursive: true, force: true });
    }
  }
});

test('suite totals are read from the closing lines, and missing totals are a failure', () => {
  const ok =
    'ℹ tests 1839\nℹ suites 0\nℹ pass 1837\nℹ fail 0\nℹ cancelled 0\nℹ skipped 2\nℹ todo 0\nℹ duration_ms 1022287.5\n';
  assert.deepEqual(PIPELINE.parseTotals(ok), {
    tests: 1839,
    pass: 1837,
    fail: 0,
    cancelled: 0,
    skipped: 2,
    todo: 0,
    duration_ms: 1022287.5,
    complete: true,
    ok: true,
  });
  assert.equal(PIPELINE.parseTotals(ok.replace('fail 0', 'fail 1')).ok, false);
  assert.equal(PIPELINE.parseTotals(ok.replace('cancelled 0', 'cancelled 3')).ok, false);
  assert.equal(PIPELINE.parseTotals('✔ something\n').ok, false);
});

test('shard totals add up, and each shard must report at least one pass', () => {
  const shard = (tests: number, extra = '') =>
    PIPELINE.parseTotals(
      `ℹ tests ${tests}\nℹ pass ${tests}\nℹ fail 0\nℹ cancelled 0\nℹ skipped 1\nℹ todo 0\nℹ duration_ms ${tests * 10}\n${extra}`,
    );
  assert.deepEqual(PIPELINE.sumTotals([shard(100), shard(50)]), {
    tests: 150,
    pass: 150,
    fail: 0,
    cancelled: 0,
    skipped: 2,
    todo: 0,
    duration_ms: 1000,
    complete: true,
    ok: true,
  });
  assert.equal(PIPELINE.sumTotals([shard(100), PIPELINE.parseTotals('✔ something\n')]).ok, false);
  const allSkipped = PIPELINE.parseTotals(
    'ℹ tests 2\nℹ pass 0\nℹ fail 0\nℹ cancelled 0\nℹ skipped 2\n',
  );
  assert.equal(allSkipped.complete, true);
  assert.equal(allSkipped.ok, false);
  assert.equal(PIPELINE.sumTotals([shard(100), allSkipped]).ok, false);
  assert.equal(
    PIPELINE.sumTotals([
      shard(100),
      PIPELINE.parseTotals('ℹ tests 5\nℹ pass 4\nℹ fail 1\nℹ cancelled 0\n'),
    ]).ok,
    false,
  );
  assert.equal(PIPELINE.sumTotals([]).ok, false);
});

test('health fails on a restart, an error line or a worker that stopped checking in', () => {
  const fine = {
    active: 'active',
    restartsBefore: 0,
    restartsAfter: 0,
    journal: '',
    workersBefore: ['LinuxBox', 'BuildHost'],
    workersAfter: ['LinuxBox', 'BuildHost'],
  };
  assert.deepEqual(PIPELINE.judgeHealth(fine), []);
  assert.deepEqual(
    PIPELINE.judgeHealth({
      ...fine,
      active: 'failed',
      restartsAfter: 2,
      journal: 'TypeError: x is not a function\nok',
      workersAfter: ['LinuxBox'],
    }),
    [
      'service is failed',
      'service restarted 2 times',
      '1 error-like journal lines, first: TypeError: x is not a function',
      'workers no longer checking in: BuildHost',
    ],
  );
});

test('health ignores a recoverable warning or text that merely mentions failure', () => {
  const journal = [
    'Warning: APNs is off: configure a push key to enable it.',
    'Provider health check failed once; recovered on retry.',
    'Delivered bot reply: “The warning message says TypeError: x”.',
  ].join('\n');
  assert.deepEqual(
    PIPELINE.judgeHealth({
      active: 'active',
      restartsBefore: 0,
      restartsAfter: 0,
      journal,
      workersBefore: ['LinuxBox'],
      workersAfter: ['LinuxBox'],
    }),
    [],
  );
});

test('health passes a worker that checked in after the switch and then went quiet, but not every worker doing so (D-647)', () => {
  const fine = {
    active: 'active',
    restartsBefore: 0,
    restartsAfter: 0,
    journal: '',
    workersBefore: ['MacBook', 'LinuxBox', 'BuildHost'],
    workersAfter: ['LinuxBox', 'BuildHost'],
  };
  assert.deepEqual(
    PIPELINE.judgeHealth({ ...fine, workersSinceSwitch: ['MacBook', 'LinuxBox', 'BuildHost'] }),
    [],
  );
  assert.deepEqual(
    PIPELINE.judgeHealth({ ...fine, workersSinceSwitch: ['LinuxBox', 'BuildHost'] }),
    ['workers no longer checking in: MacBook'],
  );
  assert.deepEqual(
    PIPELINE.judgeHealth({
      ...fine,
      workersAfter: [],
      workersSinceSwitch: ['MacBook', 'LinuxBox', 'BuildHost'],
    }),
    ['every worker went quiet after checking in: MacBook, LinuxBox, BuildHost'],
  );
});

const GB = 1024 ** 3;

test('activation refuses below 3 GB free before anything is stopped, and tells the owner', async () => {
  const host = fakeHost({ free: 2 * GB });
  const result = await PIPELINE.tick(host);
  assert.deepEqual([result.state, result.step], ['failed', 'activate']);
  assert.match(result.message!, /2\.0 GB free/);
  assert.ok(!host.calls.includes('activate'));
  assert.equal(host.state.liveDir, '/rel/old/app');
  assert.deepEqual(host.notices, [['failed', 'a'.repeat(40)]]);
});

test('the pipeline keeps its newest 10 backups and one a day for 14 days, never a backup a person made (D-650)', () => {
  const now = Date.UTC(2026, 10, 30, 12);
  const pad = (value: number) => String(value).padStart(2, '0');
  const at = (day: number, hour: number) =>
    `pre-${`${day}${hour}`.padEnd(12, 'a')}-202611${pad(day)}T${pad(hour)}0000Z`;
  const today = Array.from({ length: 12 }, (_, hour) => at(30, hour));
  const earlier = [20, 15, 10].flatMap((day) => [at(day, 8), at(day, 9)]);
  const old = [at(1, 8), at(1, 9)];
  const manual = [
    'pre-w56-20261105T141948Z',
    '20261103T173433Z-stopped',
    'pre-39db0c-watch-20261104T100000Z',
    'unguarded-computers-20261111',
  ];
  const removed = PIPELINE.backupsToRemove([...old, ...manual, ...earlier, ...today], now);
  assert.deepEqual(
    removed.sort(),
    [at(30, 0), at(30, 1), at(20, 8), at(15, 8), at(15, 9), at(10, 8), at(10, 9), ...old].sort(),
  );
  assert.deepEqual(PIPELINE.backupsToRemove(today.slice(0, 10), now), []);
  assert.deepEqual(PIPELINE.backupsToRemove(manual, now), []);
});

test('a fetch that keeps failing tells the owner once after 15 minutes, and a good fetch ends the outage', async () => {
  const live = 'b'.repeat(40);
  let at = Date.parse('2026-12-24T10:00:00.000Z');
  const host = fakeHost({ fetchFails: true, now: () => new Date(at).toISOString() });
  const failedTick = () => assert.rejects(PIPELINE.tick(host), /Permission denied/);
  const minutes = (n: number) => (at += n * 60_000);

  await failedTick();
  minutes(5);
  await failedTick();
  assert.deepEqual(host.notices, []);
  assert.equal(host.state.outage!.since, '2026-12-24T10:00:00.000Z');
  assert.equal(host.state.outage!.toldAt, null);

  minutes(10);
  await failedTick();
  assert.deepEqual(host.notices, [['fetch-failed', live]]);
  assert.equal(host.state.outage!.toldAt, '2026-12-24T10:15:00.000Z');
  minutes(5);
  await failedTick();
  assert.equal(host.notices.length, 1);
  assert.deepEqual(
    host.calls.filter((call) => call !== 'unlock'),
    [],
  );

  host.state.fetchFails = false;
  assert.equal((await PIPELINE.tick(host)).state, 'live');
  assert.equal(host.state.outage, null);
  assert.equal(host.notices.length, 1);
});

test('a fetch alert that reached no device is tried again on the next tick', async () => {
  let at = Date.parse('2026-12-24T10:20:00.000Z');
  const host = fakeHost({
    fetchFails: true,
    delivered: 0,
    outage: { since: '2026-12-24T10:00:00.000Z', toldAt: null, message: 'x' },
    now: () => new Date(at).toISOString(),
  });
  await assert.rejects(PIPELINE.tick(host), /Permission denied/);
  assert.equal(host.state.outage!.toldAt, null);
  host.state.delivered = 2;
  at += 5 * 60_000;
  await assert.rejects(PIPELINE.tick(host), /Permission denied/);
  assert.equal(host.notices.length, 2);
  assert.equal(host.state.outage!.toldAt, '2026-12-24T10:25:00.000Z');
});

test('the host keeps a fetch outage between ticks and forgets it when the fetch works', () => {
  const stateDir = scratch();
  try {
    const host = createHost({ ...DEFAULTS, stateDir });
    const outage = { since: '2026-12-24T10:00:00.000Z', toldAt: null, message: 'git fetch failed' };
    assert.equal(host.fetchOutage(), null);
    host.saveFetchOutage(outage);
    assert.deepEqual(createHost({ ...DEFAULTS, stateDir }).fetchOutage(), outage);
    host.saveFetchOutage(null);
    assert.equal(host.fetchOutage(), null);
    host.saveFetchOutage(null);
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test('a failed fetch alert keeps the fetch error, and a server with nothing live sends none', async () => {
  const outage = { since: '2026-12-24T10:00:00.000Z', toldAt: null, message: 'x' };
  const now = () => '2026-12-24T11:00:00.000Z';
  const broken = fakeHost({ fetchFails: true, outage, now });
  broken.notify = async () => {
    throw new Error('no notifier');
  };
  await assert.rejects(PIPELINE.tick(broken), /Permission denied/);
  assert.match(broken.logs.join('\n'), /fetch alert failed: no notifier/);
  const empty = fakeHost({ fetchFails: true, outage, now });
  empty.liveCommit = async () => null;
  await assert.rejects(PIPELINE.tick(empty), /Permission denied/);
  assert.deepEqual(empty.notices, []);
});

test('every tick sweeps what ended runs left, keeping the run it works on, and a failed sweep never stops a release', async () => {
  const sha = 'a'.repeat(40);
  const failed = fakeHost({ fail: { suite: true } });
  await PIPELINE.tick(failed);
  const next = fakeHost({ runs: failed.runs });
  next.runs.get(sha)!.steps.stage = fake<NonNullable<Run['steps']['stage']>>({
    id: 'stage1',
    done: true,
  });
  assert.equal((await PIPELINE.tick(next)).state, 'failed');
  assert.deepEqual(next.swept, [[sha, 'stage1']]);
  assert.match(next.logs.join('\n'), /swept 1 leftovers of ended runs: \/ci\/work\/old/);
  assert.deepEqual((await PIPELINE.tick(fakeHost({ live: sha }))).state, 'up-to-date');

  const broken = fakeHost({ sweepFails: true });
  assert.equal((await PIPELINE.tick(broken)).state, 'live');
  assert.match(broken.logs.join('\n'), /sweep failed: disk is read-only/);
});

test("the sweep removes ended runs' work, stage and old rehearsal directories, old releases and backups beyond retention, never what a release still needs", async () => {
  const { existsSync, realpathSync, utimesSync } = await import('node:fs');
  const { createHost, DEFAULTS } = await import('../../ops/release/host.ts');
  const root = realpathSync(scratch());
  const dir = (...parts: string[]) => {
    const path = join(root, ...parts);
    mkdirSync(path, { recursive: true });
    return path;
  };
  const config = {
    ...DEFAULTS,
    stateDir: dir('state'),
    ciRoot: dir('ci'),
    releases: dir('releases'),
    rehearsalRoot: dir('tmp'),
    backups: dir('backups'),
    current: join(root, 'current'),
    origins: ['https://botroom.test'],
  };
  const names = [
    'linked',
    'old1',
    'staged',
    'old2',
    'previous',
    'live',
    'n1',
    'n2',
    'n3',
    'n4',
    'n5',
  ];
  for (const name of names) {
    dir('releases', name, 'app');
    writeFileSync(join(config.releases, name, 'made-by'), 'botroom-release\n');
  }
  dir('releases', 'manual', 'app');
  symlinkSync(
    join(config.releases, 'linked', 'app', 'node_modules'),
    join(config.releases, 'n1', 'app', 'node_modules'),
  );
  writeFileSync(
    join(config.releases, 'live', 'release-evidence.json'),
    JSON.stringify({ previous: join(config.releases, 'previous', 'app') }),
  );
  names.forEach((name, index) => utimesSync(join(config.releases, name), index * 60, index * 60));
  symlinkSync(join(config.releases, 'live', 'app'), config.current);
  const sha = 'c'.repeat(40);
  for (const name of ['cccccccccccc', 'dddddddddddd', 'eeeeeeeeeeee']) {
    dir('ci', 'work', name, 'src');
    dir('state', 'stage', name);
  }
  dir('ci', 'npm-cache');
  for (const stamp of [
    '20261111T080000Z',
    '20261111T090000Z',
    '20261112T080000Z',
    '20261112T090000Z',
  ])
    dir('tmp', `botroom-rehearsal-${stamp}`);
  dir('tmp', 'brt-1');
  const stamp = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  const backups = Array.from(
    { length: 11 },
    (_, hour) =>
      `pre-${String(hour).padStart(12, '0')}-${stamp}T${String(hour).padStart(2, '0')}0000Z`,
  );
  for (const name of [...backups, 'pre-w56-20261105T141948Z']) dir('backups', name);

  const removed = createHost(config).sweep(sha, 'staged');
  const left = (path: string) => existsSync(join(root, path));
  for (const path of [
    'ci/work/cccccccccccc',
    'state/stage/cccccccccccc',
    'ci/npm-cache',
    'tmp/brt-1',
    'tmp/botroom-rehearsal-20261112T080000Z',
    'tmp/botroom-rehearsal-20261112T090000Z',
    'backups/pre-w56-20261105T141948Z',
    `backups/${backups[1]}`,
    `backups/${backups[10]}`,
    ...['live', 'previous', 'staged', 'linked', 'manual', 'n1', 'n2', 'n3', 'n4', 'n5'].map(
      (name) => `releases/${name}`,
    ),
  ])
    assert.ok(left(path), `${path} is kept`);
  const gone = [
    'ci/work/dddddddddddd',
    'ci/work/eeeeeeeeeeee',
    'state/stage/dddddddddddd',
    'state/stage/eeeeeeeeeeee',
    'tmp/botroom-rehearsal-20261111T080000Z',
    'tmp/botroom-rehearsal-20261111T090000Z',
    'releases/old1',
    'releases/old2',
    `backups/${backups[0]}`,
  ];
  for (const path of gone) assert.ok(!left(path), `${path} is removed`);
  assert.deepEqual(removed.map((path) => path.slice(root.length + 1)).sort(), gone.sort());
  rmSync(root, { recursive: true, force: true });
});

test('a failed activation goes to rollback only when the error says the switch happened', async () => {
  for (const [switched, state, rolledBack] of [
    [true, 'rolled-back', true],
    [false, 'failed', false],
  ] as const) {
    const host = fakeHost();
    host.activate = async () => {
      throw new PIPELINE.StepFailed('activate', 'activation exited 1', {
        switched,
        previous: '/releases/before/app',
      });
    };
    const result = await PIPELINE.tick(host);
    assert.deepEqual([result.state, result.step], [state, 'activate']);
    assert.equal(host.calls.includes('rollback'), rolledBack);
    if (rolledBack)
      assert.equal(
        host.state.liveDir,
        '/releases/before/app',
        'the rollback restores the release activation replaced',
      );
  }
});

test('approval resumes a run held at the rehearsal and no run held at another step', async () => {
  const sha = 'a'.repeat(40),
    message = 'held at the suite';
  const run = fake<Run>({
    sha,
    state: 'held',
    heldAt: 'suite',
    message,
    steps: { source: { done: true } },
  });
  const host = fakeHost({ approved: true, runs: new Map([[sha, run]]), current: sha });
  assert.deepEqual(await PIPELINE.tick(host), { state: 'held', sha, step: 'suite', message });
  assert.deepEqual(host.calls, ['unlock']);
  assert.equal(host.runs.get(sha)!.state, 'held');
});

test('with the releases folder behind a symlink, the sweep keeps what a release needs, and verify and activate still recognise the live release', async () => {
  const { existsSync, realpathSync, utimesSync } = await import('node:fs');
  const root = realpathSync(scratch());
  try {
    const dir = (...parts: string[]) => {
      const path = join(root, ...parts);
      mkdirSync(path, { recursive: true });
      return path;
    };
    const real = dir('disk', 'releases'),
      releases = join(root, 'releases'),
      current = join(root, 'current');
    symlinkSync(real, releases);
    const config = {
      ...DEFAULTS,
      stateDir: dir('state'),
      ciRoot: dir('ci'),
      releases,
      current,
      toolDir: join(root, 'tool'),
      liveData: dir('data'),
      backups: dir('backups'),
      ownerAuth: join(root, 'auth.json'),
      envFile: join(root, 'botroom.env'),
      configDir: dir('config'),
      nodeBin: dirname(process.execPath),
      lock: join(root, 'lock'),
      rehearsalRoot: dir('tmp'),
      origins: ['https://botroom.test'],
    };
    const names = [
      'linked',
      'old1',
      'staged',
      'old2',
      'previous',
      'live',
      'n1',
      'n2',
      'n3',
      'n4',
      'n5',
    ];
    for (const name of names) {
      dir('disk', 'releases', name, 'app');
      writeFileSync(join(real, name, 'made-by'), 'botroom-release\n');
    }
    symlinkSync(
      join(releases, 'linked', 'app', 'node_modules'),
      join(real, 'n1', 'app', 'node_modules'),
    );
    writeFileSync(
      join(real, 'live', 'release-evidence.json'),
      JSON.stringify({ previous: join(releases, 'previous', 'app') }),
    );
    names.forEach((name, index) => utimesSync(join(real, name), index * 60, index * 60));
    symlinkSync(join(real, 'live', 'app'), current);
    const sha = 'c'.repeat(40),
      host = createHost(config);

    assert.deepEqual(host.sweep(sha, 'staged').sort(), [
      join(releases, 'old1'),
      join(releases, 'old2'),
    ]);
    for (const name of ['live', 'previous', 'staged', 'linked', 'n1', 'n2', 'n3', 'n4', 'n5'])
      assert.ok(existsSync(join(real, name, 'made-by')), `${name} is kept`);

    const verified = await host.record(
      fake<Run>({ sha, scope: 'verify', steps: { stage: { id: 'live', created: true } } }),
    );
    assert.equal(verified.removedStage, null);
    assert.ok(
      existsSync(join(real, 'live', 'made-by')),
      'a verify run never removes the live release',
    );

    rmSync(current);
    symlinkSync(join(real, 'staged', 'app'), current);
    database(
      join(config.liveData, 'app.sqlite'),
      'CREATE TABLE runs(status); CREATE TABLE execution_jobs(status, workerId, generation, received, dispatchedAt); CREATE TABLE dream_jobs(status);',
    );
    dir('state', 'runs', sha.slice(0, 12));
    await assert.rejects(
      host.activate(
        fake<Run>({
          sha,
          steps: { stage: { id: 'staged' }, rehearsal: { base: join(real, 'live', 'app') } },
        }),
      ),
      (error: { detail?: { switched?: boolean } }) => error.detail?.switched === true,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('release checks run react doctor after typed lint and stop when it fails', async () => {
  const root = scratch();
  try {
    const sha = 'd'.repeat(40);
    const stateDir = join(root, 'state');
    const ciRoot = join(root, 'ci');
    mkdirSync(join(stateDir, 'runs', sha.slice(0, 12)), { recursive: true });
    const config = { ...DEFAULTS, stateDir, ciRoot, nodeBin: '/fake/node/bin' };
    const seen: string[] = [];
    const passing = createHost(config, {
      ciExec: async (_cmd, args) => {
        seen.push(args.join(' '));
        return { code: 0, out: '' };
      },
    });
    const result = await passing.checks(fake<Run>({ sha }));
    const lintIndex = result.passed.indexOf('typed lint');
    const doctorIndex = result.passed.indexOf('react doctor');
    assert.ok(lintIndex >= 0 && doctorIndex === lintIndex + 1);
    assert.ok(seen.includes('run doctor:web'));
    assert.ok(seen.includes('run check:tool-governance'));
    assert.ok(seen.includes('run check:docs-truth'));

    const failing = createHost(config, {
      ciExec: async (_cmd, args) => ({
        code: args.join(' ') === 'run doctor:web' ? 1 : 0,
        out: 'web/src/Rows.tsx:1 warning react-doctor/no-array-index-as-key: bad key',
      }),
    });
    await assert.rejects(
      failing.checks(fake<Run>({ sha })),
      (error: { step?: string; message?: string }) =>
        error.step === 'checks' && (error.message ?? '').includes('react doctor exited 1'),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
