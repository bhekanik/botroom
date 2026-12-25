import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../../server/store/store.ts';
import { Knowledge } from '../../server/memory/knowledge.ts';
import { Dream } from '../../server/memory/dream.ts';
import type { TestContext } from 'node:test';

function nightly(t: TestContext, start: string) {
  const directory = mkdtempSync(join(tmpdir(), 'botroom-s45-'));
  const store = new Store(join(directory, 'app.sqlite'));
  const bot = store.createBot({
    name: 'A',
    instructions: 'A',
    provider: 'fixture',
    model: 'fixture',
  });
  store.addChat('a', bot.id, 'Project');
  store.setTimezone('Europe/London');
  let clock = Date.parse(start);
  const knowledge = new Knowledge(store, join(directory, 'knowledge'));
  let entry = 0;
  const dream = new Dream(store, knowledge, {
    entries: async (_id, query, limit) => ({
      items: [
        {
          id: ++entry,
          model: [{ role: 'user', content: `Fact ${entry}: the boiler is a Worcester.` }],
        },
      ]
        .filter((e) => query.order !== 'descending' || e.id)
        .slice(0, limit),
    }),
    generate: async () => '{"notes":[],"reason":"Scripted night."}',
    now: () => clock,
  });
  t.after(async () => {
    await dream.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { store, bot, dream, at: (iso: string) => (clock = Date.parse(iso)), now: () => clock };
}

const local = (at: number) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    dateStyle: 'short',
    timeStyle: 'short',
    hour12: false,
  }).format(at);

test('S45: the preview lasts five minutes, 03:00 stays 03:00 local across both clock changes, and one pass runs per local day', async (t) => {
  const n = nightly(t, '2026-10-23T12:00:00Z');
  const first = n.dream.preview(n.bot.id);
  assert.deepEqual(first.occurrences.map(local), [
    '24/10/2026, 03:00',
    '25/10/2026, 03:00',
    '26/10/2026, 03:00',
  ]);
  assert.deepEqual(
    first.occurrences.map((at) => new Date(at).toISOString()),
    ['2026-10-24T02:00:00.000Z', '2026-10-25T03:00:00.000Z', '2026-10-26T03:00:00.000Z'],
    'the clocks go back on 25 October, so 03:00 moves from 02:00Z to 03:00Z',
  );
  n.at('2026-10-23T12:05:01Z');
  assert.throws(
    () => n.dream.configure({ botId: n.bot.id, previewId: first.id, confirmed: true }),
    /Preview/,
    'a preview older than five minutes is refused',
  );
  const second = n.dream.preview(n.bot.id);
  n.at('2026-10-23T12:06:00Z');
  const on = n.dream.configure({ botId: n.bot.id, previewId: second.id, confirmed: true });
  assert.equal(on.enabled, true);
  assert.equal(on.nextDue, Date.parse('2026-10-24T02:00:00Z'));

  const days: string[] = [];
  for (const at of ['2026-10-24T02:00:30Z', '2026-10-25T03:00:30Z', '2026-10-26T03:00:30Z']) {
    n.at(at);
    n.dream.dispatchNightly();
    const job = n.store.db
      .prepare(
        "SELECT id, requestId FROM dream_jobs WHERE requestId LIKE 'nightly:%' AND status='running'",
      )
      .get() as { id: string; requestId: string };
    days.push(job.requestId);
    await n.dream.wait(job.id);
  }
  assert.deepEqual(days, ['nightly:2026-10-24', 'nightly:2026-10-25', 'nightly:2026-10-26']);
  n.dream.dispatchNightly();
  const count = (
    n.store.db
      .prepare("SELECT COUNT(*) AS n FROM dream_jobs WHERE requestId LIKE 'nightly:%'")
      .get() as { n: number }
  ).n;
  assert.equal(count, 3, 'a second tick on the same local day starts nothing');
});

test('S45: in spring 03:00 local is the first valid 03:00 after the gap, and a missed night is skipped, not run late', async (t) => {
  const n = nightly(t, '2027-03-26T12:00:00Z');
  const preview = n.dream.preview(n.bot.id);
  assert.deepEqual(
    preview.occurrences.map((at) => new Date(at).toISOString()),
    ['2027-03-27T03:00:00.000Z', '2027-03-28T02:00:00.000Z', '2027-03-29T02:00:00.000Z'],
    'the clocks go forward on 28 March, so 03:00 moves from 03:00Z to 02:00Z',
  );
  n.dream.configure({ botId: n.bot.id, previewId: preview.id, confirmed: true });
  n.at('2027-03-28T05:00:00Z');
  n.dream.dispatchNightly();
  const ran = (
    n.store.db
      .prepare("SELECT COUNT(*) AS n FROM dream_jobs WHERE requestId LIKE 'nightly:%'")
      .get() as { n: number }
  ).n;
  assert.equal(ran, 0, 'a pass more than a day late does not start');
  assert.equal(n.dream.settings(n.bot.id).nextDue, Date.parse('2027-03-29T02:00:00Z'));
});

test('bots due in the same minute dream one at a time, and a long reason does not discard a pass', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'botroom-serial-'));
  const store = new Store(join(directory, 'app.sqlite'));
  store.setTimezone('Europe/London');
  let clock = Date.parse('2026-12-02T12:00:00Z');
  const knowledge = new Knowledge(store, join(directory, 'knowledge'));
  let entry = 0;
  const dream = new Dream(store, knowledge, {
    entries: async (_id, _query, limit) => ({
      items: [
        {
          id: ++entry,
          model: [{ role: 'user', content: `Fact ${entry}: the boiler is a Worcester.` }],
        },
      ].slice(0, limit),
    }),
    generate: async () => JSON.stringify({ notes: [], reason: 'r'.repeat(300) }),
    now: () => clock,
  });
  t.after(async () => {
    await dream.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const bots = ['A', 'B'].map((name) => {
    const bot = store.createBot({
      name,
      instructions: name,
      provider: 'fixture',
      model: 'fixture',
    });
    store.addChat(name.toLowerCase(), bot.id, 'Project');
    const preview = dream.preview(bot.id);
    dream.configure({ botId: bot.id, previewId: preview.id, confirmed: true });
    return bot;
  });
  clock = Date.parse('2026-12-03T03:00:30Z');
  const running = () =>
    store.db.prepare("SELECT id, botId FROM dream_jobs WHERE status='running'").all() as {
      id: string;
      botId: string;
    }[];
  dream.dispatchNightly();
  const first = running();
  assert.equal(first.length, 1, 'only one pass starts while another bot is due');
  dream.dispatchNightly();
  assert.deepEqual(running(), first, 'a second tick waits for the running pass');
  await dream.wait(first[0]!.id);
  dream.dispatchNightly();
  const second = running();
  assert.equal(second.length, 1);
  assert.notEqual(second[0]!.botId, first[0]!.botId, 'the other bot dreams next');
  await dream.wait(second[0]!.id);
  const jobs = store.db
    .prepare("SELECT botId, status, report FROM dream_jobs WHERE requestId='nightly:2026-12-03'")
    .all() as { botId: string; status: string; report: string }[];
  assert.deepEqual(jobs.map((job) => job.botId).sort(), bots.map((bot) => bot.id).sort());
  for (const job of jobs) {
    assert.notEqual(
      job.status,
      'partial',
      'a reason over 240 characters is clipped, not a failure',
    );
    assert.equal((JSON.parse(job.report) as { reason: string }).reason.length, 240);
  }
});

test('a rehearsal start leaves due and unfinished dreams as they were, and a normal start does not', async (t) => {
  const n = nightly(t, '2026-12-24T12:00:00Z');
  const preview = n.dream.preview(n.bot.id);
  n.dream.configure({ botId: n.bot.id, previewId: preview.id, confirmed: true });
  const copied = n.store.db.prepare(
    "INSERT INTO dream_jobs VALUES (?,?,'a',?,?,?,?,'{\"kind\":\"nightly\"}','{}','{}','{}')",
  );
  const deadline = Date.parse('2026-12-25T03:00:45Z');
  copied.run('running-at-copy', n.bot.id, 'nightly:one', 'running', 1, deadline);
  copied.run('partial-at-copy', n.bot.id, 'nightly:two', 'partial', 2, deadline);
  n.at('2026-12-25T03:01:33Z');
  const rows = () =>
    ['dream_jobs', 'dream_settings', 'dream_staging', 'dream_effects'].map((table) =>
      n.store.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(),
    );
  const before = rows();
  const started = (rehearsal: boolean) =>
    new Dream(n.store, n.dream.knowledge, {
      entries: n.dream.entries,
      generate: n.dream.generate,
      now: n.now,
      rehearsal,
    });
  for (let start = 1; start <= 2; start++) {
    const dream = started(true);
    await dream.tick();
    await dream.close();
    assert.deepEqual(rows(), before, `rehearsal start ${start} changes no row`);
  }
  const live = started(false);
  await live.tick();
  await live.close();
  const status = (id: string) =>
    (n.store.db.prepare('SELECT status FROM dream_jobs WHERE id=?').get(id) as { status: string })
      .status;
  assert.equal(status('running-at-copy'), 'expired');
  assert.equal(status('partial-at-copy'), 'expired');
  assert.equal(n.dream.settings(n.bot.id).nextDue, Date.parse('2026-12-26T03:00:00Z'));
});
