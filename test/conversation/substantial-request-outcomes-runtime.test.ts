import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  preparedRuntime,
  finishTotal,
  textOf,
  until,
} from '../support/substantial-request-fixture.ts';
import type { Step } from '../support/substantial-request-fixture.ts';

const request = 'Inspect the fixture readings and report their total.';

test('cached preparation restores its completion record before another executor call without another interpretation', async (t) => {
  let first = true;
  const h = await preparedRuntime(t, (messages): Step => {
    if (first) {
      first = false;
      h.runtime.store.db.prepare('DELETE FROM run_completion_briefs').run();
      return { tool: 'calculate', args: { expression: '19 + 23' } };
    }
    const last = messages.at(-1);
    if (last?.role === 'toolResult' && last.toolName === 'calculate')
      return {
        tool: 'run_outcome',
        args: { outcome: 'done', reason: 'The readings were checked.', evidence: textOf(last) },
      };
    return { text: 'The checked total is 42.' };
  });
  const bot = h.runtime.createBot({ name: 'Cached brief', provider: 'openai', model: 'gpt-4.1' });
  const chat = await h.runtime.desks.ensure(bot.id, 'owner');
  await (await h.ask(chat.id, request)).wait(h.ctx);
  await until(() => !h.runtime.store.run(chat.id), 'cached preparation settlement');
  assert.equal(h.calls.filter((call) => call.kind === 'understanding').length, 1);
  assert.equal(
    h.runtime.store.db.prepare('SELECT COUNT(*) AS n FROM run_completion_briefs').get()!.n,
    1,
  );
});

test('a completion persistence failure prevents main execution instead of taking the understanding timeout fallback', async (t) => {
  const h = await preparedRuntime(t, finishTotal);
  h.runtime.store.db.exec(
    "CREATE TRIGGER refuse_completion BEFORE INSERT ON run_completion_briefs BEGIN SELECT RAISE(ABORT,'completion persistence unavailable'); END",
  );
  const bot = h.runtime.createBot({
    name: 'Persistence failure',
    provider: 'openai',
    model: 'gpt-4.1',
  });
  const chat = await h.runtime.desks.ensure(bot.id, 'owner');
  try {
    await (await h.ask(chat.id, request)).wait(h.ctx);
  } catch (error) {
    assert.match(String(error), /completion persistence unavailable/);
  }
  await until(() => !h.runtime.store.run(chat.id), 'failed preparation settlement');
  assert.equal(h.calls.filter((call) => call.kind === 'conversation').length, 0);
  assert.equal(
    h.runtime.store.db
      .prepare("SELECT COUNT(*) AS n FROM activity WHERE chatId=? AND kind='understanding'")
      .get(chat.id)!.n,
    0,
  );
  assert.equal(h.runtime.store.latestRun(chat.id)!.status, 'failed');
});

test('a prepared non-parser task delivers its checked result through one original-root repair without another prompt', async (t) => {
  const h = await preparedRuntime(t, finishTotal);
  const bot = h.runtime.createBot({ name: 'Totals', provider: 'openai', model: 'gpt-4.1' });
  const chat = await h.runtime.desks.ensure(bot.id, 'owner');
  const submission = await h.ask(chat.id, request);
  await submission.wait(h.ctx);
  const root = String(
    h.runtime.store.db
      .prepare('SELECT rootRunId FROM runs WHERE chatId=? ORDER BY rowid LIMIT 1')
      .get(chat.id)!.rootRunId,
  );
  assert.equal(
    h.runtime.store.db.prepare('SELECT 1 FROM run_done_when WHERE rootRunId=?').get(root),
    undefined,
  );
  await until(
    () =>
      h.runtime.store
        .slicesOf(root)
        .some(
          (run) =>
            run.status === 'completed' &&
            h.runtime.workItems.outcomeFor(run.id)?.outcome === 'done',
        ),
    'checked completion',
  );
  const transcript = await h.runtime.transcript(chat.id);
  assert.ok(
    transcript.entries.some((entry) =>
      (entry.model ?? []).some(
        (message) => message.role === 'assistant' && textOf(message) === 'The checked total is 42.',
      ),
    ),
  );
  assert.equal(h.runtime.store.slicesOf(root).length, 2);
  assert.equal(h.calls.filter((call) => call.kind === 'understanding').length, 1);
  assert.deepEqual(
    h.runtime.store.db
      .prepare(`SELECT f.status FROM run_follow_through f
    JOIN run_follow_through_meta m ON m.sourceRunId=f.sourceRunId WHERE f.rootRunId=? AND m.reason='missing_outcome'
    AND f.status NOT IN ('observing','settled')`)
      .all(root)
      .map((row) => row.status),
    ['started'],
  );
});

test('a prepared simple answer remains one main call because observation is not a completion obligation', async (t) => {
  const h = await preparedRuntime(t, finishTotal);
  const bot = h.runtime.createBot({ name: 'Simple', provider: 'openai', model: 'gpt-4.1' });
  const chat = await h.runtime.desks.ensure(bot.id, 'owner');
  await (await h.ask(chat.id, 'What is 2 + 2?')).wait(h.ctx);
  await until(() => !h.runtime.store.run(chat.id), 'simple settlement');
  assert.equal(h.calls.filter((call) => call.kind === 'conversation').length, 1);
  const root = h.runtime.store.latestRun(chat.id)!.rootRunId;
  assert.equal(h.runtime.store.slicesOf(root).length, 1);
  assert.equal(
    h.runtime.store.db
      .prepare("SELECT COUNT(*) AS n FROM run_follow_through WHERE status='pending'")
      .get()!.n,
    0,
  );
  h.runtime.store.db.prepare("UPDATE runs SET status='running' WHERE id=?").run(root);
  h.runtime.store.db
    .prepare("UPDATE run_follow_through SET status='observing' WHERE sourceRunId=?")
    .run(root);
  await h.close();
  const restarted = await preparedRuntime(t, finishTotal, {}, h.directory);
  assert.equal(restarted.calls.filter((call) => call.kind === 'conversation').length, 0);
  assert.equal(
    restarted.runtime.store.db
      .prepare('SELECT status FROM run_follow_through WHERE sourceRunId=?')
      .get(root)!.status,
    'settled',
  );
});

test('an unrelated simple side answer cannot supersede the prepared original task', async (t) => {
  const h = await preparedRuntime(t, finishTotal);
  const bot = h.runtime.createBot({ name: 'Side answer', provider: 'openai', model: 'gpt-4.1' });
  const chat = await h.runtime.desks.ensure(bot.id, 'owner');
  await (await h.ask(chat.id, request)).wait(h.ctx);
  const root = String(
    h.runtime.store.db
      .prepare('SELECT rootRunId FROM runs WHERE chatId=? ORDER BY rowid LIMIT 1')
      .get(chat.id)!.rootRunId,
  );
  await (await h.ask(chat.id, 'What is 2 + 2?')).wait(h.ctx);
  await until(
    () =>
      h.runtime.store
        .slicesOf(root)
        .some(
          (run) =>
            run.status === 'completed' &&
            h.runtime.workItems.outcomeFor(run.id)?.outcome === 'done',
        ),
    'original result after side answer',
  );
  assert.equal(h.runtime.store.slicesOf(root).length, 2);
  assert.equal(
    h.runtime.store.db
      .prepare('SELECT COUNT(DISTINCT rootRunId) AS n FROM runs WHERE chatId=?')
      .get(chat.id)!.n,
    2,
  );
});

test('a restart retains the prepared obligation and starts its missing result once rather than trusting a preliminary reply', async (t) => {
  let closing: Promise<void> | null = null;
  const first = await preparedRuntime(t, finishTotal, {
    beforeAdmission: async ({ source }) => {
      if (source === 'internal') {
        closing ??= first.close();
        throw new Error('Coordinator closing.');
      }
    },
  });
  const bot = first.runtime.createBot({ name: 'Restart', provider: 'openai', model: 'gpt-4.1' });
  const chat = await first.runtime.desks.ensure(bot.id, 'owner');
  await (await first.ask(chat.id, request)).wait(first.ctx);
  const root = first.runtime.store.latestRun(chat.id)!.rootRunId;
  await until(() => closing !== null, 'interrupted repair admission');
  await closing;
  const second = await preparedRuntime(t, finishTotal, {}, first.directory);
  await until(
    () =>
      second.runtime.store
        .slicesOf(root)
        .some(
          (run) =>
            run.status === 'completed' &&
            second.runtime.workItems.outcomeFor(run.id)?.outcome === 'done',
        ),
    'restart completion',
  );
  assert.equal(second.runtime.store.slicesOf(root).length, 2);
  assert.equal(second.calls.filter((call) => call.kind === 'understanding').length, 0);
  assert.equal(
    second.runtime.store.db
      .prepare('SELECT classification FROM run_completion_briefs WHERE sourceRunId=?')
      .get(root)!.classification,
    'standard',
  );
});

for (const change of ['stop', 'share-revoke'] as const)
  test(`a prepared repair cannot renew its original scope after ${change}`, async (t) => {
    let reached = false;
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    t.after(() => release());
    const h = await preparedRuntime(t, finishTotal, {
      beforeAdmission: async ({ source }) => {
        if (source === 'internal') {
          reached = true;
          await hold;
        }
      },
    });
    const bot = h.runtime.createBot({ name: 'Scope', provider: 'openai', model: 'gpt-4.1' });
    const chat = await h.runtime.desks.ensure(bot.id, 'owner');
    await (await h.ask(chat.id, request)).wait(h.ctx);
    await until(() => reached, 'repair admission');
    const before = h.calls.filter((call) => call.kind === 'conversation').length;
    if (change === 'stop') await h.runtime.stop(chat.id);
    else
      for (const shared of [true, false])
        h.runtime.privacy.share({
          subject: 'bot',
          id: bot.id,
          person: 'account:partner',
          shared,
          actor: 'owner',
          actionId: randomUUID(),
        });
    release();
    await until(
      () =>
        h.runtime.store.db
          .prepare("SELECT 1 FROM run_follow_through WHERE status IN ('cancelled','failed')")
          .get(),
      'refused obligation',
    );
    assert.equal(h.calls.filter((call) => call.kind === 'conversation').length, before);
  });
