import test from 'node:test';
import assert from 'node:assert/strict';
import { runScriptSegment } from '../../server/tools/index.ts';
import type {
  CodeModeToolCallOutcome,
  JournaledCall,
  ScriptJournal,
  ScriptSegmentInput,
} from '../../server/tools/index.ts';

const START = Date.parse('2030-01-02T03:04:05.000Z');
const HOUR = 3_600_000;

function notebook() {
  const rows = new Map<number, JournaledCall>();
  const events: { name: string; data: unknown }[] = [];
  const settle = (id: number, seq: number, at: number, outcome: string) => {
    const row = rows.get(id)!;
    assert.equal(row.seq, null, 'a step settles once');
    Object.assign(row, { seq, at, outcome });
  };
  const journal: ScriptJournal = {
    calls: () => [...rows.values()].map((row) => ({ ...row })),
    record: (call) => void rows.set(call.id, { ...call, seq: null, at: null, outcome: null }),
    settle,
    takeEvent: (id, name, seq, at) => {
      const index = events.findIndex((event) => event.name === name);
      if (index < 0) return null;
      const [event] = events.splice(index, 1);
      const outcome = JSON.stringify({ ok: true, value: event!.data });
      settle(id, seq, at, outcome);
      return outcome;
    },
  };
  return { rows, events, journal };
}

function script(code: string, options: Partial<ScriptSegmentInput> = {}) {
  const book = notebook();
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const clock = { at: START };
  const run = (extra: Partial<ScriptSegmentInput> = {}) =>
    runScriptSegment({
      code,
      input: {},
      state: null,
      startedAt: START,
      seed: 7,
      tools: [],
      journal: book.journal,
      now: () => clock.at,
      callTool: async (name, args): Promise<CodeModeToolCallOutcome> => {
        calls.push({ name, args });
        return { ok: true, value: { n: calls.length, args } };
      },
      ...options,
      ...extra,
    });
  return { ...book, calls, clock, run };
}

test('a script that sleeps continues after the wait without repeating its earlier calls', async () => {
  const { calls, clock, run } = script(`
    const first = await tools.read({ page: 1 });
    await sleep(2 * 3600000);
    const second = await tools.read({ page: 2 });
    return { first: first.n, second: second.n };
  `);
  assert.deepEqual(await run(), { status: 'waiting', wakeAt: START + 2 * HOUR });
  assert.equal(calls.length, 1);

  clock.at += HOUR;
  assert.deepEqual(await run(), { status: 'waiting', wakeAt: START + 2 * HOUR });
  assert.equal(calls.length, 1, 'an early start changes nothing');

  clock.at += HOUR;
  const done = await run();
  assert.equal(done.status, 'finished');
  assert.deepEqual(done.status === 'finished' && done.result, { first: 1, second: 2 });
  assert.deepEqual(
    calls.map((call) => call.args),
    [{ page: 1 }, { page: 2 }],
  );
});

test('time and random numbers repeat exactly in every part of a run', async () => {
  const { clock, run } = script(`
    const before = [Date.now(), new Date().toISOString(), Math.random(), new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', timeStyle: 'medium' }).format()];
    await tools.keep({ before });
    await sleep(1000);
    return { before, after: Date.now(), isDate: new Date() instanceof Date, parsed: new Date('2030-01-01T00:00:00Z').getTime() };
  `);
  assert.equal((await run()).status, 'waiting');
  clock.at += 5 * HOUR;
  const done = await run();
  assert.equal(done.status, 'finished', JSON.stringify(done));
  const result = (done as { result: { before: unknown[]; after: number } }).result;
  assert.equal(result.before[0], START);
  assert.equal(result.before[1], new Date(START).toISOString());
  assert.equal(result.before[3], '03:04:05');
  assert.equal(result.after, START + 5 * HOUR);
});

test('a script receives an event that arrives before or after it starts to wait', async () => {
  const { events, run } = script(`
    const one = await waitForEvent('reply', { timeoutMs: 60000 });
    const two = await waitForEvent('reply', { timeoutMs: 60000 });
    return { one, two };
  `);
  events.push({ name: 'reply', data: { text: 'early' } });
  assert.deepEqual(await run(), { status: 'waiting', wakeAt: START + 60_000 });
  events.push({ name: 'other', data: {} }, { name: 'reply', data: { text: 'late' } });
  const done = await run();
  assert.deepEqual(done.status === 'finished' && done.result, {
    one: { text: 'early' },
    two: { text: 'late' },
  });
  assert.equal(events.length, 1);
});

test('waitForEvent returns null when its time is up', async () => {
  const { clock, run } = script(
    `return { reply: await waitForEvent('reply', { timeoutMs: 1000 }) };`,
  );
  assert.equal((await run()).status, 'waiting');
  clock.at += 1000;
  const done = await run();
  assert.deepEqual(done.status === 'finished' && done.result, { reply: null });
});

test('a race keeps the same winner after a restart', async () => {
  const { events, clock, run } = script(`
    const winner = await Promise.race([
      sleep(60000).then(() => 'timer'),
      waitForEvent('go').then(() => 'event'),
    ]);
    await tools.note({ winner });
    await sleep(3600000);
    return { winner };
  `);
  assert.equal((await run()).status, 'waiting');
  events.push({ name: 'go', data: {} });
  assert.equal((await run()).status, 'waiting');
  clock.at += 2 * HOUR;
  const done = await run();
  assert.deepEqual(done.status === 'finished' && done.result, { winner: 'event' });
});

test('a call without a recorded result runs again after a stop', async () => {
  const controller = new AbortController();
  const { calls, rows, run } = script(`return await tools.read({});`);
  const stopped = run({
    signal: controller.signal,
    callTool: () => {
      controller.abort();
      return new Promise(() => {});
    },
  });
  assert.deepEqual(await stopped, { status: 'interrupted' });
  assert.equal(rows.size, 1);
  assert.equal((await run()).status, 'finished');
  assert.equal(calls.length, 1);
});

test('a run stops when the replay does not match the journal', async () => {
  const { rows, clock, run } = script(`
    await tools.read({ page: 1 });
    await sleep(1000);
    return {};
  `);
  assert.equal((await run()).status, 'waiting');
  rows.get(1)!.args = '{"page":9}';
  clock.at += 1000;
  const done = await run();
  assert.equal(done.status, 'failed');
  assert.match((done as { error: string }).error, /did not repeat its earlier steps/);
});

test('more calls than one part allows continue in the next part', async () => {
  const { calls, run } = script(
    `const all = await Promise.all([1, 2, 3, 4, 5].map((n) => tools.read({ n })));
     return { count: all.length };`,
    { limits: { segmentToolCalls: 2 } },
  );
  assert.deepEqual(await run(), { status: 'waiting', wakeAt: START });
  assert.equal(calls.length, 2);
  assert.equal((await run()).status, 'waiting');
  const done = await run();
  assert.deepEqual(done.status === 'finished' && done.result, { count: 5 });
  assert.equal(calls.length, 5);
});

test('limits, failures and approval needs end the run with a clear reason', async () => {
  const failing = async (code: string, options: Partial<ScriptSegmentInput>, expected: RegExp) => {
    const done = await script(code, options).run();
    assert.equal(done.status, 'failed', code);
    assert.match((done as { error: string }).error, expected);
    return done as { step?: string };
  };
  await Promise.all([
    failing(`while (true) {}`, { limits: { stepMs: 300 } }, /computed for more than/),
    failing(`await new Promise(() => {}); return {};`, {}, /never settles/),
    failing(`await sleep(31 * 86400000);`, {}, /at most 30 days/),
    failing(
      `for (let i = 0; i < 5; i++) await tools.read({ i });`,
      { limits: { totalCalls: 3 } },
      /more than 3 calls/,
    ),
    failing(
      `const page = await tools.read({}); return page;`,
      { callTool: async () => ({ ok: true, value: 'x'.repeat(300_000) }) },
      /larger than/,
    ),
    failing(`return 'x'.repeat(200000);`, {}, /output exceeds/i),
    failing(`return {{{`, {}, /syntax error/i),
    failing(
      `await tools.gated({}); return {};`,
      {
        callTool: async () => ({
          ok: false,
          error: 'Needs a person.',
          abort: { status: 'needs_owner_approval', tool: 'gated' },
        }),
      },
      /Needs a person/,
    ).then((done) => assert.equal(done.step, 'gated')),
  ]);
});

test('a script can catch a failed call and go on', async () => {
  const { run } = script(
    `try { await tools.read({}); } catch (error) { return { caught: error.message }; }`,
    { callTool: async () => ({ ok: false, error: 'Offline.' }) },
  );
  const done = await run();
  assert.deepEqual(done.status === 'finished' && done.result, { caught: 'Offline.' });
});
