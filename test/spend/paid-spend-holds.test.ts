import test from 'node:test';
import assert from 'node:assert/strict';
import { Voice } from '../../server/voice/voice.ts';
import { WebSearch } from '../../server/tools/web-search.ts';
import { meteredModels } from '../../server/models/metered-models.ts';
import { DG_A } from '../support/voice-fixture.ts';
import {
  fixture,
  storage,
  modelClient,
  modelCase,
  bounded,
  tick,
  INPUT,
  QUERY_KEY,
} from '../support/paid-spend-fixture.ts';
import type { TestContext } from 'node:test';
import type { FallbackRouting } from '../../server/models/index.ts';
import type { SpendHoldHandle } from '../../server/spend/index.ts';
import type { Credentials } from '../../server/vault/index.ts';

type Fixture = Awaited<ReturnType<typeof fixture>>;

test(
  'a model call cancelled after admission and before dispatch sends nothing',
  { timeout: 15_000 },
  ((t) => modelCase(t, 'openrouter', 'admitted')) as (t: TestContext) => void,
);

function finishModel(f: Fixture, usage = true) {
  const response = f.state.response!;
  response.write(
    `data: ${JSON.stringify({ id: 's48', choices: [{ index: 0, delta: { content: 'Synthetic answer' }, finish_reason: 'stop' }] })}\n\n`,
  );
  if (usage)
    response.write(
      `data: ${JSON.stringify({ id: 's48', choices: [], usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 } })}\n\n`,
    );
  response.end('data: [DONE]\n\n');
}

test('final model usage settles once even when the caller reads the result again', async (t) => {
  const h = await modelClient(t, 'openrouter');
  let attempt!: SpendHoldHandle;
  const reserve = h.openrouter.holds.reserve.bind(h.openrouter.holds);
  h.openrouter.holds.reserve = (input) => {
    attempt = reserve(input);
    return attempt;
  };
  const stream = h.metered.streamSimple(h.model, INPUT, { sessionId: 's48-session' });
  await bounded(h.f.accepted.promise);
  finishModel(h.f);
  const [first, second] = await bounded(Promise.all([stream.result(), stream.result()]));
  assert.equal(first.stopReason, 'stop');
  assert.equal(second.usage.totalTokens, 150);
  await tick();
  attempt.finish({
    complete: true,
    record: () => assert.fail('Repeated finalization must not record usage again'),
  });
  assert.equal(h.f.state.calls, 1);
  assert.equal(h.openrouter.reservedMicros('owner'), 0);
  assert.deepEqual(h.openrouter.status('owner').unknownHolds, []);
  assert.equal(h.s.rows().length, 1);
  assert.equal(h.s.rows()[0]!.amountMicros, 180);
});

test('partial paid usage keeps its hold and cannot be erased by repeated result or release calls', async (t) => {
  const h = await modelCase(t, 'openrouter', 'output', true);
  const before = h.openrouter.status('owner').unknownHolds;
  assert.equal(before.length, 1);
  assert.equal(before[0]!.amountMicros, h.observation.heldBefore);
  await h.stream.result();
  h.openrouter.release(before[0]!.id);
  h.openrouter.release(before[0]!.id);
  assert.deepEqual(h.openrouter.status('owner').unknownHolds, before);
  assert.equal(h.s.rows().length, 1);
});

test('a complete model answer without usage, or a ledger write failure, keeps an inspectable hold', async (t) => {
  for (const ledgerFails of [false, true]) {
    const h = await modelClient(t, 'openrouter');
    if (ledgerFails)
      h.s.costs.record = () => {
        throw new Error('Synthetic ledger failure');
      };
    const stream = h.metered.streamSimple(h.model, INPUT, { sessionId: 's48-session' });
    await bounded(h.f.accepted.promise);
    finishModel(h.f, ledgerFails);
    await bounded(stream.result());
    await tick();
    const unknown = h.openrouter.status('owner').unknownHolds;
    assert.equal(unknown.length, 1);
    assert.match(
      unknown[0]!.reason!,
      ledgerFails ? /Usage could not be saved/ : /Final usage is unknown/,
    );
    assert.equal(h.s.rows().length, 0);
    assert.equal(h.f.state.calls, 1);
  }
});

test('a member’s lost model response holds both budgets, survives a month boundary and refuses new dispatch', async (t) => {
  const h = await modelClient(t, 'openrouter', { account: 'account:b' });
  h.openrouter.periodStart = () => Date.UTC(2026, 9, 1);
  h.openrouter.holds.now = () => Date.UTC(2026, 9, 31, 23, 59);
  h.openrouter.credentials.setShared('openrouter', true);
  const cancel = new AbortController();
  const stream = h.metered.streamSimple(h.model, INPUT, {
    sessionId: 's48-session',
    signal: cancel.signal,
  });
  await bounded(h.f.accepted.promise);
  cancel.abort();
  await bounded(stream.result());
  await tick();
  const unknown = h.openrouter.status('account:b').unknownHolds;
  assert.equal(unknown.length, 1);
  assert.deepEqual(h.openrouter.status('owner').unknownHolds, unknown);
  assert.deepEqual(h.openrouter.status('account:c').unknownHolds, []);
  for (const account of ['owner', 'account:b'])
    assert.equal(h.s.budgets.overallSpend(account).reservedMicros, unknown[0]!.amountMicros);
  h.openrouter.periodStart = () => Date.UTC(2026, 10, 1);
  h.openrouter.setCap('owner', 0.01);
  const refused = await h.metered
    .streamSimple(h.model, INPUT, { sessionId: 's48-session' })
    .result();
  assert.match(refused.errorMessage!, /Final usage is unknown/);
  assert.equal(h.f.state.calls, 1);
  assert.deepEqual(h.openrouter.status('owner').unknownHolds, unknown);
});

test('real model fallback retains the uncertain attempt and dispatches each route only once', async (t) => {
  const h = await modelClient(t, 'openrouter', { status: 503 }),
    next = await fixture(t);
  const alternative = { ...h.model, id: 'openai/gpt-6-sol', baseUrl: `${next.url}/v1` };
  const attempts: Parameters<FallbackRouting['ledger']['record']>[1][] = [];
  const fallback: FallbackRouting = {
    chain: () => [{ provider: alternative.provider, model: alternative.id }],
    ledger: { attempts: () => attempts, record: (_id, row) => attempts.push(row) },
    resolve: (_account, ref) => ({ model: ref.model === h.model.id ? h.model : alternative }),
    name: (_account, ref) => ref.model,
    changed: () => {},
  };
  const models = meteredModels(h.models, {
    ...h.s,
    openrouter: h.openrouter,
    fallback,
    requestOf: () => ({ account: 'owner', chatId: 's48-chat', runId: 's48-run' }),
  });
  models.bindSession('s48-session', 's48-chat');
  const stream = models.streamSimple(h.model, INPUT, { sessionId: 's48-session', maxRetries: 2 });
  await bounded(h.f.accepted.promise);
  await bounded(
    Promise.race([
      next.accepted.promise,
      stream
        .result()
        .then((message) =>
          assert.fail(`Fallback ended before the next dispatch: ${JSON.stringify(message)}`),
        ),
    ]),
  );
  finishModel(next);
  assert.equal((await bounded(stream.result())).stopReason, 'stop');
  await tick();
  assert.equal(h.f.state.calls, 1);
  assert.equal(next.state.calls, 1);
  assert.equal(h.openrouter.status('owner').unknownHolds.length, 1);
  assert.ok(h.openrouter.reservedMicros('owner') > 0);
  assert.equal(h.s.rows().filter((row) => row.amountMicros > 0).length, 1);
});

test('speech: an accepted lost response retains both payer holds, frees local work slots and keeps the owner’s limits private', async (t) => {
  const f = await fixture(t),
    s = storage(t);
  s.keys.set('owner', 'deepgram', DG_A);
  const voice = new Voice({ ...s, endpoints: { deepgram: f.url } });
  (voice.credentials as Credentials).setShared('deepgram', true);
  const run = () =>
    voice
      .speak('account:b', { text: 's'.repeat(400), provider: 'deepgram' })
      .catch((error: Error) => ({ message: error.message }));
  const running = run();
  await bounded(f.accepted.promise);
  f.state.response!.destroy();
  await bounded(running);
  await tick();
  const unknown = voice.view('account:b').unknownHolds;
  assert.equal(unknown.length, 1);
  assert.deepEqual(voice.view('owner').unknownHolds, unknown);
  assert.deepEqual(voice.view('account:c').unknownHolds, []);
  assert.equal(s.rows().length, 0);
  assert.equal(voice.inflight.size, 0);
  assert.equal(voice.speaking.size, 0);
  s.budgets.setCap('owner', 'speech', 0.01);
  const refused = (await run()) as { message: string };
  assert.match(refused.message, /Final usage is unknown/);
  assert.doesNotMatch(refused.message, /\$0\.01/, 'the owner’s limit stays private');
  s.budgets.setCap('owner', 'speech', null);
  s.budgets.setOverall('owner', 0.01);
  const overallRefused = (await run()) as { message: string };
  assert.match(overallRefused.message, /Final usage is unknown/);
  assert.doesNotMatch(overallRefused.message, /\$0\.01/, 'the owner’s overall limit stays private');
  assert.equal(f.state.calls, 1);
});

test('a shared search limit explains the owner’s unknown work without exposing it to the member', async (t) => {
  const f = await fixture(t),
    s = storage(t);
  s.keys.set('owner', 'tavily', QUERY_KEY);
  const search = new WebSearch({ ...s, endpoints: { tavily: f.url } });
  (search.credentials as Credentials).setShared('tavily', true);
  const running = search.search('owner', { query: 'Synthetic owner request' });
  await bounded(f.accepted.promise);
  f.state.response!.destroy();
  await bounded(running);
  s.budgets.setCap('owner', 'web_search', 0.01);
  const refused = await search.search('account:b', { query: 'Synthetic member request' });
  assert.equal(refused.status, 'over_cap');
  assert.match(refused.message as string, /Final usage is unknown/);
  assert.deepEqual(search.view('account:b').unknownHolds, []);
  assert.equal(search.view('owner').unknownHolds.length, 1);
  assert.equal(f.state.calls, 1);
});
