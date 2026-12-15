import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { attenuate } from '../../server/policy/index.ts';
import { DelegatedRuns } from '../../server/work/index.ts';
import {
  ctx,
  deferred,
  fixture,
  runsOf,
  shortenNextRoot,
  toolResults,
  until,
} from '../../test/support/helper-background-fixture.ts';

test(
  'D-795 spike: an ownerless teammate can share the root and survive the caller slice, but its stored authority still expires',
  { timeout: 30_000 },
  async (t) => {
    const f = await fixture(t);
    const gate = deferred();
    t.after(() => gate.resolve());
    f.script.parent = (call) =>
      call.input.includes('Caller work')
        ? { hang: true }
        : call.input.includes('Independent child work') && call.step === 0
          ? { wait: gate.promise, then: { tool: ['calculate', { expression: '6*7' }] } }
          : { text: 'Settled.' };
    shortenNextRoot(f.runtime, (id) => id === f.desk.id, 1500);
    const caller = f.send('Caller work');
    assert.ok(await until(() => !!f.runtime.store.run(f.desk.id)));
    const parent = f.runtime.store.run(f.desk.id);
    assert.ok(parent);
    const teammate = f.runtime.createBot({ name: 'PA', instructions: 'Test teammate.' }, 'owner');
    const child = await f.runtime.createChat(teammate.id, 'Independent teammate', f.desk.id);
    const authority = attenuate(
      { policy: f.runtime.policy },
      {
        runId: parent.id,
        rootRunId: parent.rootRunId,
        account: 'owner',
        botId: f.bot.id,
        principals: [f.bot.id],
        tools: ['calculate'],
        deadline: parent.deadline,
        labels: f.runtime.store.requestLabels(parent.rootRunId),
      },
      { kind: 'teammate', childBotId: teammate.id },
    );
    const delegated = new DelegatedRuns(f.runtime.store.db);
    const requestId = `delegate-${randomUUID()}`;
    delegated.reserve({
      rootRunId: parent.rootRunId,
      parentChatId: f.desk.id,
      targetBotId: teammate.id,
      requestId,
      authority,
    });
    delegated.attach(requestId, child.id);
    const submission = await f.runtime.submit(
      child.id,
      'Independent child work',
      requestId,
      { ...parent, deadline: Date.now() + 60_000 },
      { source: 'internal', account: 'owner' },
    );
    const childRun = f.runtime.store.run(child.id);
    assert.ok(childRun);
    assert.equal(childRun.rootRunId, parent.rootRunId);
    assert.equal(f.runtime.requesters.root(childRun.rootRunId), 'owner');
    assert.ok(await until(() => runsOf(f.runtime, f.desk.id).length >= 2));
    await caller;
    assert.equal(f.runtime.store.run(child.id)?.id, childRun.id);
    assert.ok(Date.now() >= authority.expiresAt);
    gate.resolve();
    await submission.wait(ctx);
    assert.ok(
      await until(async () => (await toolResults(f.runtime, child.id, 'calculate')).length > 0),
    );
    const results = await toolResults(f.runtime, child.id, 'calculate');
    assert.match(
      results.join('\n'),
      /the turn that asked for this task has ended, and its authority with it/,
    );
    t.diagnostic(
      JSON.stringify({
        sameRoot: true,
        sameRequester: true,
        callerSlices: runsOf(f.runtime, f.desk.id).length,
        childSurvivedCallerSlice: true,
        childToolRefusedAfterAuthorityExpiry: true,
        callerDeadline: parent.deadline,
        childDeadline: childRun.deadline,
        authorityExpiresAt: authority.expiresAt,
      }),
    );
  },
);

test(
  'D-795 spike: removing the parent deadline alone refuses teammate admission',
  { timeout: 30_000 },
  async (t) => {
    const f = await fixture(t);
    f.script.parent = () => ({ hang: true });
    const caller = f.send('Caller work');
    assert.ok(await until(() => !!f.runtime.store.run(f.desk.id)));
    const parent = f.runtime.store.run(f.desk.id);
    assert.ok(parent);
    const teammate = f.runtime.createBot({ name: 'PA', instructions: 'Test teammate.' }, 'owner');
    const child = await f.runtime.createChat(teammate.id, 'Independent teammate', f.desk.id);
    await assert.rejects(
      f.runtime.submit(
        child.id,
        'Independent child work',
        `delegate-${randomUUID()}`,
        { id: parent.id, rootRunId: parent.rootRunId },
        { source: 'internal', account: 'owner' },
      ),
      /Delegation no longer authorized at admission/,
    );
    assert.equal(f.runtime.store.latestRun(child.id), undefined);
    await f.runtime.stop(f.desk.id);
    await caller;
    t.diagnostic('No child run was admitted when the caller slice deadline was omitted.');
  },
);
