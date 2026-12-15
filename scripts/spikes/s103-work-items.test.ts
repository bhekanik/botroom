import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assign, initialTransition, setup, transition } from 'xstate';

const require = createRequire(import.meta.url);
const version: unknown = require('xstate/package.json').version;
let executed = 0;
const pilot = setup({
  types: {} as {
    context: { revision: number; dueAt: number | null };
    events:
      | { type: 'close'; expectedRevision: number }
      | { type: 'due'; dueAt: number; now: number };
  },
  actions: {
    notify: () => {
      executed += 1;
    },
  },
  guards: {
    current: ({ context, event }) =>
      event.type === 'close' && event.expectedRevision === context.revision,
    due: ({ context, event }) =>
      event.type === 'due' && event.dueAt === context.dueAt && event.dueAt <= event.now,
  },
}).createMachine({
  id: 's103',
  initial: 'open',
  context: { revision: 1, dueAt: 5_000 },
  states: {
    open: {
      on: {
        close: {
          guard: 'current',
          target: 'done',
          actions: [assign({ revision: ({ context }) => context.revision + 1 }), 'notify'],
        },
        due: { guard: 'due', actions: assign({ dueAt: null }) },
      },
    },
    done: {},
  },
});

test('S103 exact package, pure initialization, assignments and action mapping', () => {
  assert.equal(version, '5.33.4');
  const [initial, initialActions] = initialTransition(pilot);
  assert.equal(initial.value, 'open');
  assert.deepEqual(initialActions, []);
  const [closed, actions] = transition(pilot, initial, { type: 'close', expectedRevision: 1 });
  assert.equal(closed.value, 'done');
  assert.equal(closed.context.revision, 2);
  assert.equal(executed, 0, 'pure transition does not call the external action');
  const effects = actions.map((action) => {
    if (action.type !== 'notify' || action.params !== undefined)
      throw new Error('Unsupported action');
    return { type: 'item.closed' };
  });
  assert.deepEqual(effects, [{ type: 'item.closed' }]);
  assert.throws(
    () =>
      [{ type: 'xstate.spawnChild' }].map((action) => {
        if (action.type !== 'notify') throw new Error('Unsupported action');
      }),
    /Unsupported action/,
  );
});

test('S103 row codec restores without entry effects and rejects unknown versions or corrupt rows', () => {
  const decode = (
    row: { status: unknown; revision: unknown; dueAt: unknown },
    modelVersion = 1,
  ) => {
    if (
      modelVersion !== 1 ||
      !['open', 'done'].includes(String(row.status)) ||
      !Number.isSafeInteger(row.revision) ||
      Number(row.revision) < 1 ||
      (row.dueAt !== null && (!Number.isSafeInteger(row.dueAt) || Number(row.dueAt) <= 0))
    )
      throw new Error('Recovery refused');
    return pilot.resolveState({
      value: String(row.status),
      context: {
        revision: Number(row.revision),
        dueAt: row.dueAt === null ? null : Number(row.dueAt),
      },
    });
  };
  const restored = decode({ status: 'open', revision: 2, dueAt: 5_000 });
  assert.equal(
    transition(pilot, restored, { type: 'close', expectedRevision: 1 })[0].value,
    'open',
  );
  const [closed] = transition(pilot, restored, { type: 'close', expectedRevision: 2 });
  const rawPersisted = pilot.getPersistedSnapshot(closed);
  const rawRestored = pilot.resolveState(JSON.parse(JSON.stringify(rawPersisted)));
  assert.equal(rawRestored.value, 'done');
  assert.equal(decode({ status: 'done', revision: 3, dueAt: null }).value, 'done');
  assert.equal(executed, 0);
  assert.throws(() => decode({ status: 'open', revision: 1, dueAt: null }, 2), /Recovery refused/);
  assert.throws(() => decode({ status: 'missing', revision: 1, dueAt: null }), /Recovery refused/);
  assert.throws(() => decode({ status: 'open', revision: 0, dueAt: null }), /Recovery refused/);
});

test('S103 absolute due time survives restore and rejects stale or early deadline identities', () => {
  const restored = pilot.resolveState({ value: 'open', context: { revision: 4, dueAt: 8_000 } });
  assert.equal(
    transition(pilot, restored, { type: 'due', dueAt: 5_000, now: 9_000 })[0].context.dueAt,
    8_000,
  );
  assert.equal(
    transition(pilot, restored, { type: 'due', dueAt: 8_000, now: 7_000 })[0].context.dueAt,
    8_000,
  );
  assert.equal(
    transition(pilot, restored, { type: 'due', dueAt: 8_000, now: 9_000 })[0].context.dueAt,
    null,
  );
});

test('S103 rollback, committed receipt, and uncertain dispatch never become a fresh effect', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(
      "CREATE TABLE item(status TEXT, revision INTEGER); INSERT INTO item VALUES ('open',1); CREATE TABLE receipt(id TEXT PRIMARY KEY, result TEXT)",
    );
    let effects = 0;
    const apply = (id: string, crash: 'beforeCommit' | 'afterCommit' | 'afterDispatch' | null) => {
      db.exec('BEGIN IMMEDIATE');
      const prior = db.prepare('SELECT result FROM receipt WHERE id=?').get(id);
      if (prior) {
        db.exec('COMMIT');
        return 'replayed';
      }
      db.exec("UPDATE item SET status='done',revision=revision+1");
      db.prepare('INSERT INTO receipt VALUES (?,?)').run(
        id,
        JSON.stringify({ status: 'done', effectId: id }),
      );
      if (crash === 'beforeCommit') {
        db.exec('ROLLBACK');
        return 'interrupted';
      }
      db.exec('COMMIT');
      if (crash === 'afterCommit') return 'interrupted';
      effects += 1;
      if (crash === 'afterDispatch') return 'unknown';
      return 'applied';
    };
    assert.equal(apply('rollback', 'beforeCommit'), 'interrupted');
    assert.equal(db.prepare('SELECT status FROM item').get()?.status, 'open');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM receipt').get()?.n, 0);
    assert.equal(apply('committed', 'afterCommit'), 'interrupted');
    assert.equal(apply('committed', null), 'replayed');
    assert.equal(effects, 0, 'a committed but undispatched callback is not retried automatically');
    assert.equal(apply('dispatched', 'afterDispatch'), 'unknown');
    assert.equal(apply('dispatched', null), 'replayed');
    assert.equal(effects, 1, 'an unknown external result is not a new attempt');
  } finally {
    db.close();
  }
});

test('S103 process exits around commit and dispatch preserve durable operation identity', () => {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-s103-'));
  const source = `
    import { DatabaseSync } from 'node:sqlite';
    import { appendFileSync } from 'node:fs';
    const [file, marker, crash] = process.argv.slice(1);
    const db = new DatabaseSync(file);
    db.exec('BEGIN IMMEDIATE');
    if (db.prepare('SELECT id FROM receipt WHERE id=?').get('close-one')) { db.exec('COMMIT'); process.exit(0); }
    db.exec("UPDATE item SET status='done',revision=revision+1; INSERT INTO receipt VALUES ('close-one','done')");
    if (crash === 'beforeCommit') process.exit(21);
    db.exec('COMMIT');
    if (crash === 'afterCommit') process.exit(22);
    appendFileSync(marker, 'close-one\\n');
    if (crash === 'afterDispatch') process.exit(23);
    db.close();
  `;
  try {
    for (const [crash, exitCode, status, count] of [
      ['beforeCommit', 21, 'open', 0],
      ['afterCommit', 22, 'done', 0],
      ['afterDispatch', 23, 'done', 1],
    ] as const) {
      const file = join(dir, `${crash}.sqlite`),
        marker = join(dir, `${crash}.effects`);
      const seed = new DatabaseSync(file);
      seed.exec(
        "CREATE TABLE item(status TEXT,revision INTEGER); INSERT INTO item VALUES ('open',1); CREATE TABLE receipt(id TEXT PRIMARY KEY,result TEXT)",
      );
      seed.close();
      const child = spawnSync(
        process.execPath,
        ['--input-type=module', '-e', source, file, marker, crash],
        { encoding: 'utf8' },
      );
      assert.equal(child.status, exitCode, child.stderr);
      const restored = new DatabaseSync(file);
      assert.equal(restored.prepare('SELECT status FROM item').get()?.status, status);
      assert.equal(
        restored.prepare('SELECT COUNT(*) AS n FROM receipt').get()?.n,
        status === 'open' ? 0 : 1,
      );
      restored.close();
      assert.equal(
        existsSync(marker) ? readFileSync(marker, 'utf8').trim().split('\n').length : 0,
        count,
      );
      if (status === 'done') {
        const replay = spawnSync(
          process.execPath,
          ['--input-type=module', '-e', source, file, marker, 'retry'],
          { encoding: 'utf8' },
        );
        assert.equal(replay.status, 0, replay.stderr);
        assert.equal(
          existsSync(marker) ? readFileSync(marker, 'utf8').trim().split('\n').length : 0,
          count,
        );
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
