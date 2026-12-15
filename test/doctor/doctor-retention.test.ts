import test from 'node:test';
import assert from 'node:assert/strict';
import { Doctor } from '../../server/doctor/doctor.ts';
import { DoctorJudge } from '../../server/doctor/doctor-judge.ts';
import {
  AUDIT_DAYS,
  CLOSED_CASE_DAYS,
  DoctorRetention,
} from '../../server/doctor/doctor-retention.ts';
import { Privacy } from '../../server/access/index.ts';
import { Store } from '../../server/store/store.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { DoctorJudgeOptions, DoctorOptions } from '../../server/doctor/index.ts';

const DAY = 86_400_000;
const CLOSED = ['healed', 'gave_up', 'not_retried', 'superseded', 'stopped', 'skipped', 'off'];

function world(t: TestContext) {
  const store = new Store(':memory:'),
    privacy = new Privacy(store);
  const clock = { t: Date.UTC(2026, 10, 5, 2, 30) };
  const NEVER = () => {
    throw new Error('not here');
  };
  store.db.exec(
    'CREATE TABLE conversation_life (chatId TEXT PRIMARY KEY, resolved INTEGER NOT NULL DEFAULT 0)',
  );
  const doctor = new Doctor(store, {
    retryTurn: NEVER,
    retryState: () => null,
    staleMessage: 'stale',
    requesters: null,
    privacy,
    groups: null,
    busy: () => false,
    piStorage: fake<DoctorOptions['piStorage']>({}),
    ctx: null,
    now: () => clock.t,
    tickMs: 3_600_000,
    scanMs: 3_600_000,
  });
  doctor.judge = new DoctorJudge(store, doctor, {
    knowledge: fake<DoctorJudgeOptions['knowledge']>({}),
    generate: async () => '',
    input: async () => null,
  });
  const retention = new DoctorRetention(store, doctor);
  doctor.retention = retention;
  t.after(async () => {
    await doctor.close();
    store.close();
  });
  let n = 0;
  const db = store.db;
  const w = {
    store,
    doctor,
    retention,
    clock,
    add(
      status: string,
      days: number,
      {
        reason = null,
        chatId = `chat-${++n}`,
        runId = `run-${++n}`,
        ms = 0,
      }: { reason?: string | null; chatId?: string; runId?: string; ms?: number } = {},
    ) {
      const id = runId,
        at = clock.t - days * DAY - ms;
      db.prepare('INSERT INTO doctor_cases VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(
        id,
        chatId,
        'owner',
        status,
        'quota',
        1,
        null,
        runId,
        reason,
        at - DAY,
        at,
        'openai',
      );
      for (const type of ['found', 'scheduled', status])
        db.prepare(
          'INSERT INTO doctor_events(caseId, account, at, type, detail) VALUES (?,?,?,?,?)',
        ).run(id, 'owner', at, type, '{}');
      db.prepare('INSERT INTO doctor_judgements VALUES (?,?,?,?,?,?)').run(
        `judged-${id}`,
        id,
        'bot',
        'done',
        'because',
        at,
      );
      return id;
    },
    audit(type: string, days: number, caseId: string | null = null, ms = 0) {
      db.prepare(
        'INSERT INTO doctor_events(caseId, account, at, type, detail) VALUES (?,?,?,?,?)',
      ).run(caseId, 'owner', clock.t - days * DAY - ms, type, '{}');
    },
    chat() {
      const bot = store.createBot({
          name: `Bot ${++n}`,
          instructions: 'Help',
          provider: 'test',
          model: 'test',
        }),
        id = `c-${++n}`;
      store.addChat(id, bot.id, id);
      return id;
    },
    run(chatId: string, status: string, created: number) {
      const id = `r-${++n}`;
      db.prepare('INSERT INTO runs VALUES (?,?,?,?,?,?,?)').run(
        id,
        chatId,
        `delegate-${id}`,
        id,
        created + 600_000,
        status,
        created,
      );
      return id;
    },
    has: (id: string) => !!db.prepare('SELECT 1 FROM doctor_cases WHERE id=?').get(id),
    rows: (id: string) => ({
      events: (
        db.prepare('SELECT COUNT(*) AS n FROM doctor_events WHERE caseId=?').get(id) as {
          n: number;
        }
      ).n,
      refs: (
        db.prepare('SELECT COUNT(*) AS n FROM doctor_case_refs WHERE caseId=?').get(id) as {
          n: number;
        }
      ).n,
      judgements: (
        db.prepare('SELECT COUNT(*) AS n FROM doctor_judgements WHERE caseId=?').get(id) as {
          n: number;
        }
      ).n,
    }),
    pruned: () =>
      (
        db
          .prepare(
            "SELECT caseId, account, detail FROM doctor_events WHERE type='pruned' ORDER BY id",
          )
          .all() as { caseId: string | null; account: string; detail: string }[]
      ).map((row) => ({ ...row, detail: JSON.parse(row.detail) })),
  };
  return w;
}

test('a closed case goes after 90 days: 89 and 90 stay, 91 goes, for every closed state, a millisecond decides it, and an open case never goes', (t) => {
  const w = world(t);
  const kept = [],
    gone = [];
  for (const status of CLOSED) {
    kept.push(w.add(status, 89), w.add(status, 90));
    gone.push(w.add(status, 91));
  }
  const exact = w.add('healed', CLOSED_CASE_DAYS),
    justOver = w.add('healed', CLOSED_CASE_DAYS, { ms: 1 });
  kept.push(exact);
  gone.push(justOver);
  const open = ['waiting', 'retrying'].map((status) => w.add(status, 800));
  w.audit('found', 800, open[0]);
  kept.push(...open);
  const result = w.retention.run();
  const deleted = { cases: gone.length, events: gone.length * 3 - 1 };
  assert.deepEqual(result, deleted);
  assert.deepEqual(
    kept.filter((id) => !w.has(id)),
    [],
    'nothing inside the window goes',
  );
  assert.deepEqual(
    gone.filter((id) => w.has(id)),
    [],
    'everything outside it goes',
  );
  for (const id of open)
    assert.deepEqual(w.rows(id), { events: 3 + (id === open[0] ? 1 : 0), refs: 1, judgements: 1 });
  assert.deepEqual(
    w.pruned().map((row) => row.detail),
    [deleted],
  );
});

test('a case, its events, its page ref and its judgement are deleted together, and nobody else’s are', (t) => {
  const w = world(t);
  const old = w.add('gave_up', 120),
    fresh = w.add('gave_up', 5);
  w.store.db
    .prepare(
      "INSERT INTO doctor_judgements VALUES ('unrelated', NULL, 'bot', 'rerun', 'nothing to do', ?)",
    )
    .run(w.clock.t - 400 * DAY);
  w.store.db.prepare("INSERT INTO doctor_judge_calls VALUES ('bot', '2026-11-04')").run();
  assert.deepEqual(w.rows(old), { events: 3, refs: 1, judgements: 1 });
  w.retention.run();
  assert.equal(w.has(old), false);
  assert.deepEqual(w.rows(old), { events: 0, refs: 0, judgements: 0 });
  assert.deepEqual(w.rows(fresh), { events: 3, refs: 1, judgements: 1 });
  assert.equal(
    (
      w.store.db
        .prepare("SELECT COUNT(*) AS n FROM doctor_judgements WHERE runId='unrelated'")
        .get() as { n: number }
    ).n,
    1,
    'a judgement that belongs to no case is not this pass’s',
  );
  assert.equal(
    (w.store.db.prepare('SELECT COUNT(*) AS n FROM doctor_judge_calls').get() as { n: number }).n,
    1,
    'the one night per bot is already all it keeps',
  );
  assert.deepEqual(
    w.pruned().map((row) => [row.caseId, row.account, row.detail]),
    [[null, 'owner', { cases: 1, events: 3 }]],
  );
});

test('audit rows go after a year: 364 and 365 stay, 366 goes, for switch, nightly, pruned and a skipped event', (t) => {
  const w = world(t);
  const live = w.add('waiting', 1);
  const rows = [];
  for (const type of ['switch', 'nightly', 'pruned'])
    for (const days of [364, 365, 366]) {
      w.audit(type, days);
      rows.push([type, days]);
    }
  for (const days of [364, 365, 366]) {
    w.audit('skipped', days, live);
    rows.push(['skipped', days]);
  }
  w.audit('switch', AUDIT_DAYS, null, 1);
  rows.push(['switch', 'over by a millisecond']);
  const result = w.retention.run();
  assert.deepEqual(result, { cases: 0, events: 3 * 1 + 1 + 1 });
  const left = w.store.db
    .prepare(
      "SELECT type, (? - at) / ? AS days FROM doctor_events WHERE type<>'found' AND type<>'scheduled' AND type<>'waiting' ORDER BY id",
    )
    .all(w.clock.t, DAY)
    .filter((row) => row.type !== 'pruned' || row.days !== 0)
    .map((row) => [row.type, row.days]);
  assert.deepEqual(left, [
    ['switch', 364],
    ['switch', 365],
    ['nightly', 364],
    ['nightly', 365],
    ['pruned', 364],
    ['pruned', 365],
    ['skipped', 364],
    ['skipped', 365],
  ]);
});
