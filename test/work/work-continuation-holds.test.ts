import test from 'node:test';
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { Store } from '../../server/store/store.ts';
import { WorkItems } from '../../server/work/work-items.ts';
import { Continuations } from '../../server/work/continuations.ts';
import { Helpers } from '../../server/work/bounded-helpers.ts';
import { createWorkControls } from '../../server/work/work-controls.ts';
import { DescendantWorkHolds } from '../../server/work/descendant-work-holds.ts';
import { DelegatedRuns } from '../../server/work/delegated-runs.ts';
import { FollowThroughs } from '../../server/work/follow-through.ts';
import { createFollowThroughRunner } from '../../server/work/follow-through-runner.ts';

function fixture(t: TestContext) {
  const store = new Store(':memory:');
  new Helpers(store);
  const bot = store.createBot({
    name: 'Held work',
    instructions: 'Synthetic.',
    provider: 'fixture',
    model: 'fixture',
  });
  const chatId = 'hold-chat';
  store.db
    .prepare('INSERT INTO chats VALUES (?,?,?,?,?,?,?)')
    .run(chatId, bot.id, 'Hold', null, chatId, '[]', new Date().toISOString());
  const root = store.beginRun(chatId, 'owner-request')!;
  store.finishRun(root.id, 'completed');
  const work = new WorkItems(store, {
    scopeOf: (_chat, account) => (account === 'owner' ? { botId: bot.id, account } : null),
    assertCurrent() {},
  });
  const item = work.open(chatId, 'owner', {
    title: 'Inspect the retained result',
    doneWhen: 'Result checked',
  }).item;
  work.executions.bind(root.id, work.executions.capture(item.id));
  const calls: string[] = [];
  const jobs = new Map([
    [
      'effect',
      {
        id: 'effect',
        chatId,
        status: 'needs_review',
        input: { kind: 'agent' },
        result: { uncertainty: 'The effect may have happened.' },
      },
    ],
  ]);
  let allowed = true;
  let busy = async () => false;
  const owners: Continuations[] = [];
  function owner() {
    const c = new Continuations(
      store,
      { job: (id) => jobs.get(id) },
      {
        itemExecutions: work.executions,
        busy: () => busy(),
        isTask: () => true,
        submit: async (_chat, content, reference, parent) => {
          work.executions.assert(work.executions.request(reference));
          assert.equal(parent.rootRunId, root.rootRunId);
          if (reference === 'native-result-effect') assert.match(content, /Do not retry/);
          calls.push(reference);
        },
      },
    );
    clearInterval(c.timer);
    c.resolveExternal = () => ({ settled: true, result: { answer: 'Keep the accepted answer.' } });
    owners.push(c);
    return c;
  }
  let c = owner();
  const controls = createWorkControls({
    work,
    changed() {},
    authority: () => {
      if (!allowed) throw new Error('Original authority no longer permits release.');
      return { scope: 'private-owner', stopEpoch: 0, fingerprint: 'original' };
    },
    abort: async () => true,
    cancel: async () => true,
    hold: (id) => c.workHolds.hold(id),
    release: (id) => c.workHolds.release(id),
    pending: (id) => c.workHolds.pending(id),
    continue: async () => ({ text: '', outcome: null }),
  });
  c.watchExternal('intent', 'answer', chatId, root);
  c.watch({ id: 'effect', chatId }, root);
  c.defer({ id: 'effect', status: 'running' });
  const status = () =>
    store.db.prepare('SELECT status FROM work_items WHERE id=?').get(item.id)!.status;
  const revision = () =>
    Number(store.db.prepare('SELECT revision FROM work_items WHERE id=?').get(item.id)!.revision);
  t.after(async () => {
    for (const instance of owners) await instance.close();
    store.close();
  });
  return {
    store,
    work,
    item,
    root,
    calls,
    controls,
    status,
    revision,
    current: () => c,
    allow(value: boolean) {
      allowed = value;
    },
    busy(value: typeof busy) {
      busy = value;
    },
    async restart() {
      await c.close();
      c = owner();
      await controls.recover();
    },
    pause: () =>
      controls.pause('owner', item.id, { operationId: 'pause', expectedRevision: revision() }),
    resume: () =>
      controls.resume('owner', item.id, { operationId: 'resume', expectedRevision: revision() }),
  };
}

test('Held native uncertainty and accepted input survive owner reconstruction and release once without refreshing source runs', async (t) => {
  const h = fixture(t);
  await h.pause();
  assert.equal(h.status(), 'paused');
  assert.equal(h.current().actionStatus('intent:answer'), 'held');
  assert.equal(h.current().nativeStatus('effect'), 'held');
  await h.restart();
  await h.current().tick();
  assert.deepEqual(h.calls, []);
  h.allow(false);
  await assert.rejects(h.resume(), /original authority could not be verified/i);
  assert.equal(h.status(), 'paused');
  assert.equal(h.current().actionStatus('intent:answer'), 'held');
  h.allow(true);
  const input = { operationId: 'resume', expectedRevision: h.revision() };
  await h.controls.resume('owner', h.item.id, input);
  await h.controls.resume('owner', h.item.id, input);
  assert.equal(h.work.executions.held(h.root.id), true);
  assert.equal(h.work.executions.reference('action-result-intent-answer')!.generation, 0);
  assert.equal(h.work.executions.request('action-result-intent-answer')!.generation, 1);
  await h.current().tick();
  await h.current().tick();
  assert.deepEqual(h.calls, ['native-result-effect', 'action-result-intent-answer']);
  assert.equal(h.current().nativeStatus('effect'), 'delivered');
  assert.equal(h.current().actionStatus('intent:answer'), 'delivered');
});

test('Pause commits result holds before an owner waiting at its admission await can submit', async (t) => {
  const h = fixture(t);
  let entered!: () => void;
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const blocked = new Promise<boolean>((resolve) => {
    release = () => resolve(false);
  });
  h.busy(() => {
    entered();
    return blocked;
  });
  const tick = h.current().tick();
  await waiting;
  await h.pause();
  assert.equal(h.current().nativeStatus('effect'), 'held');
  release();
  await tick;
  assert.deepEqual(h.calls, []);
  assert.equal(h.current().actionStatus('intent:answer'), 'held');
});

test('A prepared result run without a durable input receipt stays fenced for inspection', async (t) => {
  const h = fixture(t);
  const accepted = h.store.beginRun('hold-chat', 'action-result-intent-answer', {
    rootRunId: h.root.id,
  })!;
  h.store.finishRun(accepted.id, 'interrupted');
  await h.pause();
  assert.equal(h.status(), 'pausing');
  assert.equal(h.current().actionStatus('intent:answer'), 'held');
  await h.restart();
  assert.equal(h.status(), 'pausing');
  await assert.rejects(h.resume(), /Pause must confirm/);
  assert.deepEqual(h.calls, []);
});

test('Changed retained identity and true Stop cannot release an old result', async (t) => {
  const h = fixture(t);
  await h.pause();
  h.store.db
    .prepare("UPDATE action_continuations SET referenceId='changed' WHERE id='intent:answer'")
    .run();
  await assert.rejects(h.resume(), /Retained task results/);
  assert.equal(h.status(), 'paused');
  assert.deepEqual(h.calls, []);
  h.work.stop(h.item.id, 'owner');
  await assert.rejects(h.resume(), /stopped/);
  assert.equal(h.current().nativeStatus('effect'), 'held');
});
for (const round of [0, 1])
  test(`Descendant holds retain late reports and follow-through across reconstruction and release only result references once (round ${round})`, async (t) => {
    const h = fixture(t);
    const db = h.store.db;
    const helper = new Helpers({
      db,
      chat: (id) => h.store.chat(id),
      thread: () => ({ kind: 'helper' }),
    });
    const delegate = new DelegatedRuns(db);
    const follow = new FollowThroughs(db);
    let holds = new DescendantWorkHolds(db, h.work.executions);
    const lateSource = h.store.beginRun('hold-chat', 'late-source', { rootRunId: h.root.id })!;
    h.store.finishRun(lateSource.id, 'completed');
    h.work.executions.bind(lateSource.id, h.work.executions.capture(h.item.id));
    const helperId = helper.open({
      childChatId: 'hold-chat',
      deskChatId: 'hold-chat',
      parentRunId: h.root.id,
      rootRunId: h.root.id,
      requester: 'owner',
      goal: 'Read once',
      mode: 'background',
    });
    if (round === 1) {
      helper.report(
        'hold-chat',
        { runId: h.root.id, account: 'owner' },
        {
          status: 'blocked',
          summary: 'One fixture detail is needed.',
          findings: [],
          limitations: [],
          nextAction: 'Supply the retained fixture detail.',
        },
      );
      helper.receipt(helperId, { chatId: 'hold-chat', result: 'delivered' });
      assert.equal(
        helper.resume(helperId, {
          parentRunId: h.root.id,
          rootRunId: h.root.id,
          authority: { tools: {}, labels: null, authority: 'read' },
          now: Date.now(),
        }),
        true,
      );
      assert.equal(helper.deliverable(helperId), true);
    }
    delegate.reserve({
      rootRunId: h.root.id,
      parentChatId: 'hold-chat',
      targetBotId: h.store.chat('hold-chat').botId,
      requestId: 'delegate-task-retained',
      parentRunId: h.root.id,
    });
    db.prepare(
      "UPDATE delegated_runs SET mode='background',status='running' WHERE requestId=?",
    ).run('delegate-task-retained');
    follow.observe({
      sourceRunId: h.root.id,
      rootRunId: h.root.id,
      chatId: 'hold-chat',
      account: 'owner',
      scope: 'original',
      stopEpoch: 0,
    });
    const control = createWorkControls({
      work: h.work,
      changed() {},
      authority: () => ({ scope: 'original', stopEpoch: 0, fingerprint: 'unchanged' }),
      abort: async () => {
        helper.settle('hold-chat', 'interrupted');
        return true;
      },
      cancel: async () => true,
      hold: (id) => holds.hold(id),
      release: (id) => holds.release(id),
      pending: (id) => holds.pending(id),
      continue: async () => ({ text: '', outcome: null }),
    });
    await control.pause('owner', h.item.id, {
      operationId: 'descendant-pause',
      expectedRevision: h.revision(),
    });
    assert.equal(h.status(), 'paused');
    helper.continueInBackground('hold-chat');
    helper.receipt(helperId, { chatId: 'hold-chat', result: 'delivered' });
    assert.equal(
      db.prepare('SELECT mode FROM helper_runs WHERE id=?').get(helperId)?.mode,
      'work_held',
    );
    assert.equal(helper.deliverable(helperId), false);
    helper.trace('hold-chat', [{ tool: 'calculate', args: '6*7', result: '42' }]);
    helper.report(
      'hold-chat',
      { runId: h.root.id, account: 'owner' },
      {
        status: 'completed',
        summary: 'The retained answer is 42.',
        findings: [],
        limitations: [],
      },
    );
    delegate.settleTask('delegate-task-retained', {
      status: 'completed',
      reply: 'The retained teammate answer is 42.',
    });
    follow.afterWrite = (id) => holds.retain(id);
    follow.record({
      sourceRunId: h.root.id,
      rootRunId: h.root.id,
      chatId: 'hold-chat',
      account: 'owner',
      scope: 'original',
      stopEpoch: 0,
      reason: 'missing_outcome',
    });
    holds = new DescendantWorkHolds(db, h.work.executions);
    const reconstructedHelpers = new Helpers(h.store);
    for (const id of reconstructedHelpers.running()) reconstructedHelpers.settle(id, 'interrupted');
    reconstructedHelpers.trim();
    assert.equal(reconstructedHelpers.undelivered().length, 0);
    assert.equal(new DelegatedRuns(db).outstanding().length, 0);
    assert.equal(new FollowThroughs(db).pending().length, 0);
    assert.equal(holds.rows(h.item.id).length, 3);
    assert.equal(holds.pending(h.item.id), false);
    assert.equal(
      holds.rows(h.item.id).find((row) => row.kind === 'helper')?.priorStatus,
      'completed',
    );
    const operation = { operationId: 'descendant-resume', expectedRevision: h.revision() };
    await control.resume('owner', h.item.id, operation);
    await control.resume('owner', h.item.id, operation);
    assert.equal(h.work.executions.held(h.root.id), true);
    const helperReference = Helpers.deliveryKey(helperId, round);
    assert.equal(h.work.executions.reference(helperReference)?.generation, 0);
    assert.equal(h.work.executions.resultScope(helperReference)?.generation, 1);
    assert.equal(
      delegate.task('delegate-task-retained')?.resultJson,
      JSON.stringify({ status: 'completed', reply: 'The retained teammate answer is 42.' }),
    );
    assert.equal(follow.snapshot(h.root.id)?.reason, 'missing_outcome');
    const deliveries: string[] = [];
    const runner = createFollowThroughRunner({
      store: h.store,
      helpers: helper,
      followThroughs: follow,
      heldReference: (reference, source) =>
        h.work.executions.reference(reference)
          ? h.work.executions.referenceHeld(reference)
          : h.work.executions.held(source),
      stopEpochs: new Map(),
      submissionStarts: new Set(),
      endedSlices: new Map(),
      requesters: { root: () => 'owner' },
      record: { deskOf: () => null, helperResult() {} },
      recording: (_id, write) => write(),
      privacy: { canSendIn: () => true },
      isBusy: async () => false,
      privateOwner: () => 'owner',
      contextScope: () => 'original',
      latestOfRequest: () => h.root,
      submit: async (_chat, content, reference) => {
        h.work.executions.assert(h.work.executions.request(reference));
        assert.match(content, /42/);
        deliveries.push(reference);
      },
      startNextSlice: async () => {
        deliveries.push('follow');
        return 'started';
      },
      closing: false,
    });
    await runner.deliverHelperResults();
    await runner.advanceFollowThroughs();
    await runner.deliverHelperResults();
    await runner.advanceFollowThroughs();
    assert.deepEqual(deliveries, [helperReference, 'follow']);
    assert.equal(holds.rows(h.item.id).length, 0);
    follow.record({
      sourceRunId: lateSource.id,
      rootRunId: h.root.id,
      chatId: 'hold-chat',
      account: 'owner',
      scope: 'original',
      stopEpoch: 0,
    });
    assert.equal(follow.snapshot(lateSource.id)?.status, 'work_held');
    assert.equal(holds.rows(h.item.id).length, 1);
    assert.equal(
      h.work.executions.reference(`slice-${h.root.id}-after-${lateSource.id}`)?.generation,
      0,
    );
    await runner.advanceFollowThroughs();
    assert.deepEqual(deliveries, [helperReference, 'follow']);
    assert.equal(
      helper.undelivered().length,
      0,
      'late retention does not re-hold an already delivered sibling',
    );
  });
