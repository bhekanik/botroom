import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { coordinatorInput } from '../../contracts/index.ts';
import { defaultViewEntries, publicEntry } from '../../server/conversation/index.ts';
import type { PiEntry } from '../../server/conversation/index.ts';
import {
  ctx,
  crashWithHangingTeammate,
  deferred,
  fixture,
  open,
  runsOf,
  shortenNextRoot,
  toolResults,
  until,
} from '../support/helper-background-fixture.ts';
import type { ModelCall, Script } from '../support/helper-background-fixture.ts';
import type { DelegatedTask } from '../../server/work/delegated-runs.ts';

const tasks = (f: Awaited<ReturnType<typeof fixture>>) =>
  f.runtime.store.db
    .prepare("SELECT * FROM delegated_runs WHERE mode='background' ORDER BY rowid")
    .all() as DelegatedTask[];

test(
  'background teammate work survives the caller slice, gets its own next slice, and returns one result while the caller works independently',
  { timeout: 30_000 },
  async (t) => {
    const f = await fixture(t),
      gate = deferred();
    t.after(() => gate.resolve());
    const pa = f.runtime.createBot({ name: 'PA', instructions: 'Test teammate.' }, 'owner');
    const previousChild = await f.runtime.createChat(
      pa.id,
      'Existing ownerless teammate',
      f.desk.id,
    );
    f.script.parent = (call) =>
      /Independent child task/.test(call.input) && call.step === 0
        ? { wait: gate.promise, then: { tool: ['calculate', { expression: '6*7' }] } }
        : /delegate-result|Botroom teammate result/.test(call.input)
          ? { text: 'PA returned the plan.' }
          : /Botroom slice/.test(call.input)
            ? call.step === 0
              ? { tool: ['calculate', { expression: '6*7' }] }
              : { text: 'The plan is 42.' }
            : call.step === 0
              ? {
                  tool: [
                    'message_bot',
                    { bot: pa.id, message: 'Independent child task', mode: 'background' },
                  ],
                }
              : call.step === 1
                ? { tool: ['calculate', { expression: '2+3' }] }
                : call.step === 2
                  ? {
                      tool: [
                        'run_outcome',
                        { outcome: 'done', reason: 'Finished', evidence: 'The total is 5.' },
                      ],
                    }
                  : { text: 'The independent total is 5. PA is still working.' };
    const store = f.runtime.store,
      begin = store.beginRun.bind(store);
    let shortened = false;
    store.beginRun = (...args) => {
      const run = begin(...args);
      if (args[0] === f.desk.id && !args[2])
        f.runtime.delegatedModels.set(
          previousChild.id,
          { provider: 'openai', model: 'stale-inline-model' },
          { rootRunId: run.rootRunId, senderBotId: f.bot.id },
        );
      if (args[0] !== f.desk.id && !shortened) {
        shortened = true;
        const deadline = Date.now() + 2200;
        store.db.prepare('UPDATE runs SET deadline=? WHERE id=?').run(deadline, run.id);
        return { ...run, deadline };
      }
      return run;
    };
    shortenNextRoot(f.runtime, (id) => id === f.desk.id, 1500);
    let completions = 0;
    f.runtime.push.finished = async () => {
      completions++;
      return true;
    };
    await f.send('Ask PA and calculate independently');
    assert.ok(
      (await toolResults(f.runtime, f.desk.id, 'calculate')).some((text) => /5/.test(text)),
    );
    assert.match(
      (await toolResults(f.runtime, f.desk.id, 'run_outcome')).join('\n'),
      /teammate result is still outstanding/,
    );
    assert.equal(completions, 0, 'progress does not notify request completion');
    const pendingView = (await f.runtime.snapshot(f.desk.id, 'owner')).chats.find(
      (chat) => chat.id === f.desk.id,
    );
    assert.equal(pendingView?.busy, false, 'the caller is free for independent work');
    assert.equal(
      pendingView?.pendingTeammateTask,
      true,
      'the existing Stop control can remain available',
    );
    assert.ok(await until(() => !!tasks(f)[0]?.childChatId));
    const row = tasks(f)[0];
    assert.ok(row?.childChatId);
    const originalAuthority = row.authorityJson;
    assert.ok(await until(() => runsOf(f.runtime, row.childChatId!).length >= 2));
    gate.resolve();
    assert.ok(
      await until(
        () =>
          !!f.runtime.store.db
            .prepare("SELECT 1 FROM delivery_receipts WHERE source='delegate' AND sourceId=?")
            .get(row.requestId),
      ),
    );
    const children = runsOf(f.runtime, row.childChatId);
    assert.ok(children.every((run) => run.rootRunId === row.rootRunId));
    assert.equal(f.runtime.requesters.root(row.rootRunId), 'owner');
    assert.equal(
      f.runtime.store.db
        .prepare('SELECT model FROM input_receipts WHERE runId=?')
        .get(children[0]!.id)?.model,
      pa.model,
      'background admission clears a stale inline model override',
    );
    const delivered = runsOf(f.runtime, f.desk.id).filter(
      (run) => run.requestId === `delegate-result-${row.id}`,
    );
    assert.equal(delivered.length, 1);
    assert.equal(tasks(f)[0]?.status, 'completed');
    assert.equal(
      tasks(f)[0]?.authorityJson,
      originalAuthority,
      'continuation never refreshes the stored authority',
    );
    assert.ok(
      (await toolResults(f.runtime, row.childChatId, 'calculate')).some((text) => /42/.test(text)),
      'the second child slice can still use its original tool ceiling after the caller deadline',
    );
    assert.ok(await until(() => completions > 0), 'the completion guard clears after the result');
    for (const chatId of [f.desk.id, row.childChatId]) {
      const raw = (await f.runtime.monitor(chatId)).entries;
      const visible = (await f.runtime.transcript(chatId)).entries;
      const automatic: PiEntry[] = raw.filter(
        (entry) => entry.kind === 'botroom.input' && entry.data?.runId !== row.rootRunId,
      );
      assert.ok(automatic.length > 0);
      for (const entry of automatic) {
        assert.equal(
          coordinatorInput(entry),
          true,
          'automatic delegation input is classified at admission',
        );
        assert.equal(
          defaultViewEntries([entry]).length,
          0,
          'default transcript hides machine instructions',
        );
        assert.deepEqual(
          publicEntry(entry).model,
          [],
          'public transcript hides machine instructions',
        );
        assert.equal(
          defaultViewEntries(visible).some((shown) => shown.id === entry.id),
          false,
        );
      }
      const answer = chatId === f.desk.id ? 'PA returned the plan.' : 'The plan is 42.';
      assert.ok(
        defaultViewEntries(visible).some((entry) => JSON.stringify(entry.model).includes(answer)),
        'the actual teammate result remains visible',
      );
      assert.ok(
        visible.map(publicEntry).some((entry) => JSON.stringify(entry.model).includes(answer)),
      );
      if (chatId === row.childChatId) {
        const continued = automatic.find((entry) => entry.data?.continues === true);
        assert.ok(continued);
        assert.equal(continued.data?.after, children[0]?.id);
        assert.equal(continued.data?.slice, f.runtime.store.sliceNumber(children[1]!.id));
      } else {
        const person: PiEntry | undefined = raw.find(
          (entry) => entry.kind === 'botroom.input' && entry.data?.runId === row.rootRunId,
        );
        assert.ok(person);
        assert.equal(coordinatorInput(person), false);
        assert.equal(defaultViewEntries([person]).length, 1);
        assert.ok(publicEntry(person).model.some((message) => message.role === 'user'));
      }
    }
  },
);

test(
  'a busy side question defers delivery without changing the original task root or labels',
  { timeout: 30_000 },
  async (t) => {
    const f = await fixture(t),
      childGate = deferred(),
      sideGate = deferred();
    t.after(() => {
      childGate.resolve();
      sideGate.resolve();
    });
    const pa = f.runtime.createBot({ name: 'PA', instructions: 'Test teammate.' }, 'owner');
    f.script.parent = (call) =>
      /Child side-question task/.test(call.input)
        ? { wait: childGate.promise, then: { text: 'The plan is ready.' } }
        : /Side question only/.test(call.input)
          ? { wait: sideGate.promise, then: { text: 'The side answer.' } }
          : /Botroom teammate result/.test(call.input)
            ? { text: 'Here is PA’s plan.' }
            : call.step === 0
              ? {
                  tool: [
                    'message_bot',
                    { bot: pa.id, message: 'Child side-question task', mode: 'background' },
                  ],
                }
              : { text: 'PA is working.' };
    await f.send('Ask PA');
    assert.ok(await until(() => !!tasks(f)[0]?.childChatId));
    const row = tasks(f)[0];
    assert.ok(row);
    f.runtime.store.markLabels(row.rootRunId, {
      integrity: 'untrusted',
      confidentiality: 'private',
    });
    const sideText =
      'Side question only: Botroom teammate result for the original request, not new consent.';
    const side = f.send(sideText);
    assert.ok(
      await until(() => {
        const run = f.runtime.store.run(f.desk.id);
        return !!run && run.rootRunId !== row.rootRunId;
      }),
    );
    const sideRoot = f.runtime.store.run(f.desk.id)?.rootRunId;
    assert.ok(sideRoot && sideRoot !== row.rootRunId);
    childGate.resolve();
    assert.ok(await until(() => !!tasks(f)[0]?.resultJson));
    assert.equal(
      runsOf(f.runtime, f.desk.id).filter((run) => run.requestId.startsWith('delegate-result-'))
        .length,
      0,
    );
    sideGate.resolve();
    await side;
    const sideInput = (await f.runtime.monitor(f.desk.id)).entries.find(
      (entry) => entry.kind === 'botroom.input' && entry.data?.runId === sideRoot,
    );
    assert.ok(sideInput);
    assert.equal(
      coordinatorInput(sideInput),
      false,
      'person-authored machine-like text stays a person input',
    );
    assert.equal(defaultViewEntries([sideInput]).length, 1);
    assert.ok(publicEntry(sideInput).model.some((message) => message.role === 'user'));
    assert.ok(
      await until(() =>
        runsOf(f.runtime, f.desk.id).some((run) => run.requestId === `delegate-result-${row.id}`),
      ),
    );
    const delivered = runsOf(f.runtime, f.desk.id).find(
      (run) => run.requestId === `delegate-result-${row.id}`,
    );
    assert.equal(delivered?.rootRunId, row.rootRunId);
    assert.equal(f.runtime.store.readLabels(row.rootRunId)?.integrity, 'untrusted');
    const exchangeView = (await f.runtime.snapshot(f.desk.id, 'owner')).teammateTasks;
    assert.deepEqual(
      exchangeView.map((task) => ({ ...task })),
      [
        {
          requestId: row.requestId,
          childChatId: row.childChatId,
          targetBotId: pa.id,
          status: 'completed',
        },
      ],
    );
    assert.deepEqual((await f.runtime.snapshot(f.desk.id, 'someone-else')).teammateTasks, []);
  },
);

test(
  'a restart after result admission but before its receipt repeats neither teammate work nor the result turn',
  { timeout: 30_000 },
  async (t) => {
    const f = await fixture(t);
    const pa = f.runtime.createBot({ name: 'PA', instructions: 'Test teammate.' }, 'owner');
    f.script.parent = (call) =>
      /Child restart task/.test(call.input)
        ? call.step === 0
          ? { tool: ['calculate', { expression: '6*7' }] }
          : { text: 'The answer is 42.' }
        : /Botroom teammate result/.test(call.input)
          ? { text: 'PA returned 42.' }
          : call.step === 0
            ? {
                tool: [
                  'message_bot',
                  { bot: pa.id, message: 'Child restart task', mode: 'background' },
                ],
              }
            : { text: 'PA is working.' };
    await f.send('Ask PA');
    assert.ok(await until(() => !!tasks(f)[0]?.resultJson));
    const row = tasks(f)[0];
    assert.ok(row?.childChatId);
    const deliveryId = `delegate-result-${row.id}`;
    assert.ok(
      await until(() =>
        runsOf(f.runtime, f.desk.id).some(
          (run) => run.requestId === deliveryId && run.status === 'completed',
        ),
      ),
    );
    const callsBefore = f.log.filter((call) =>
      /Child restart task|Botroom teammate result/.test(call.input),
    ).length;
    f.runtime.store.db
      .prepare("DELETE FROM delivery_receipts WHERE source='delegate' AND sourceId=?")
      .run(row.requestId);
    f.runtime.store.db.prepare('UPDATE bots SET name=? WHERE id=?').run('Renamed PA', pa.id);
    await f.restart();
    assert.ok(
      await until(
        () =>
          !!f.runtime.store.db
            .prepare("SELECT 1 FROM delivery_receipts WHERE source='delegate' AND sourceId=?")
            .get(row.requestId),
      ),
    );
    assert.equal(
      f.log.filter((call) => /Child restart task|Botroom teammate result/.test(call.input)).length,
      callsBefore,
    );
    assert.equal(
      runsOf(f.runtime, f.desk.id).filter((run) => run.requestId === deliveryId).length,
      1,
    );
    assert.equal((await toolResults(f.runtime, row.childChatId, 'calculate')).length, 1);
    await f.runtime.stop(f.desk.id);
    const afterStop = f.log.length;
    await assert.rejects(
      f.runtime.submit(
        f.desk.id,
        'A stale result continuation',
        'late-after-stop',
        { rootRunId: row.rootRunId },
        { source: 'internal', account: 'owner' },
      ),
      { code: 'original_private_admission_changed' },
    );
    assert.equal(
      f.log.length,
      afterStop,
      'Stop also fences later continuations after the result receipt',
    );
  },
);

test(
  'a task admitted in SQLite but not delivered to Pi resumes once after restart',
  { timeout: 30_000 },
  async (t) => {
    const f = await fixture(t);
    const pa = f.runtime.createBot({ name: 'PA', instructions: 'Test teammate.' }, 'owner');
    f.script.parent = (call) =>
      /Child admission boundary/.test(call.input)
        ? call.step === 0
          ? { tool: ['calculate', { expression: '6*7' }] }
          : { text: 'The result is 42.' }
        : /Botroom teammate result/.test(call.input)
          ? { text: 'PA returned 42.' }
          : call.step === 0
            ? {
                tool: [
                  'message_bot',
                  { bot: pa.id, message: 'Child admission boundary', mode: 'background' },
                ],
              }
            : { hang: true };
    const caller = f.send('Ask PA');
    assert.ok(await until(() => tasks(f).length === 1));
    const row = tasks(f)[0];
    assert.ok(row);
    assert.equal(row.childChatId, null, 'the caller is still busy, before the background sweep');
    const child = await f.runtime.createChat(pa.id, 'Admitted before crash', f.desk.id);
    f.runtime.store.db
      .prepare("UPDATE delegated_runs SET childChatId=?,status='running' WHERE requestId=?")
      .run(child.id, row.requestId);
    const admitted = f.runtime.store.beginRun(child.id, row.requestId, {
      rootRunId: row.rootRunId,
    });
    const originalBody = 'Child admission boundary\nOriginal body before the process stopped.';
    f.runtime.attachments.admit(
      admitted,
      originalBody,
      [],
      f.runtime.preferences.chatModel(child.id).effective,
    );
    f.runtime.store.db
      .prepare('UPDATE delegated_runs SET inputTextsJson=? WHERE requestId=?')
      .run(JSON.stringify({ [row.requestId]: originalBody }), row.requestId);
    f.script.parent = (call) =>
      /Child admission boundary/.test(call.input)
        ? call.step === 0
          ? { tool: ['calculate', { expression: '6*7' }] }
          : { text: 'The result is 42.' }
        : { text: 'Waiting or reporting.' };
    await f.restart();
    await caller;
    assert.ok(
      await until(
        () =>
          !!f.runtime.store.db
            .prepare(
              "SELECT 1 FROM delivery_receipts WHERE source='delegate' AND sourceId=? AND result='delivered'",
            )
            .get(row.requestId),
      ),
    );
    assert.equal(runsOf(f.runtime, child.id).length, 1);
    assert.equal(runsOf(f.runtime, child.id)[0]?.id, admitted.id);
    assert.equal((await toolResults(f.runtime, child.id, 'calculate')).length, 1);
    assert.ok(
      f.log.some((call) => call.input.includes('Original body before the process stopped.')),
      'recovery uses the durable admission text, not a regenerated brief',
    );
  },
);

test(
  'SIGKILL recovery keeps the completed teammate effect and delivers its result once',
  { timeout: 60_000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'delegate-sigkill-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const ids = await crashWithHangingTeammate(dir);
    assert.equal(ids.exit.signal, 'SIGKILL');
    const log: ModelCall[] = [],
      script: Script = {
        helper: () => undefined,
        parent: (call) =>
          /SIGKILL delegate work/.test(call.input)
            ? call.step === 0
              ? {
                  tool: [
                    'work_open',
                    {
                      title: 'SIGKILL delegated effect',
                      doneWhen: 'The durable effect is recorded.',
                      authority: 'read',
                    },
                  ],
                }
              : { text: 'The recovered teammate result is ready.' }
            : { text: 'PA returned the recovered result.' },
      };
    const runtime = await open(dir, script, log);
    t.after(() => runtime.close());
    assert.ok(
      await until(
        () =>
          !!runtime.store.db
            .prepare(
              "SELECT 1 FROM delivery_receipts WHERE source='delegate' AND sourceId=? AND result='delivered'",
            )
            .get(ids.requestId),
      ),
    );
    const row = runtime.store.db
      .prepare('SELECT id,status FROM delegated_runs WHERE requestId=?')
      .get(ids.requestId);
    assert.ok(row);
    const deliveryId = `delegate-result-${row.id}`;
    assert.ok(
      await until(() =>
        runsOf(runtime, ids.desk).some(
          (run) => run.requestId === deliveryId && run.status === 'completed',
        ),
      ),
    );
    assert.equal(row.status, 'completed');
    assert.equal(
      runtime.store.db
        .prepare("SELECT COUNT(*) AS n FROM work_items WHERE title='SIGKILL delegated effect'")
        .get()?.n,
      1,
    );
    assert.equal((await toolResults(runtime, ids.child, 'work_open')).length, 1);
    assert.equal(runtime.store.latestRun(ids.child)?.id, ids.childRunId);
    assert.equal(runtime.store.latestRun(ids.child)?.rootRunId, ids.rootRunId);
    const resumed = log.filter((call) => /SIGKILL delegate work/.test(call.input));
    assert.equal(resumed.length, 1);
    assert.equal(resumed[0]?.step, 1, 'the resumed model sees the already completed effect');
    assert.equal(runsOf(runtime, ids.desk).filter((run) => run.requestId === deliveryId).length, 1);
    assert.equal(log.filter((call) => /Botroom teammate result/.test(call.input)).length, 1);
  },
);

test(
  'Stop persists before a pending teammate can be admitted, including after restart',
  { timeout: 30_000 },
  async (t) => {
    const f = await fixture(t);
    const pa = f.runtime.createBot({ name: 'PA', instructions: 'Test teammate.' }, 'owner');
    f.script.parent = (call) =>
      /Pending child effect/.test(call.input)
        ? { tool: ['calculate', { expression: '6*7' }] }
        : call.step === 0
          ? {
              tool: [
                'message_bot',
                { bot: pa.id, message: 'Pending child effect', mode: 'background' },
              ],
            }
          : { hang: true };
    const caller = f.send('Ask PA pending');
    assert.ok(await until(() => tasks(f).length === 1));
    const row = tasks(f)[0];
    assert.ok(row);
    assert.equal(row.childChatId, null);
    await f.runtime.stop(f.desk.id);
    await caller;
    await f.restart();
    assert.equal(tasks(f)[0]?.status, 'cancelled');
    assert.equal(tasks(f)[0]?.childChatId, null);
    assert.equal(f.log.filter((call) => /Pending child effect/.test(call.input)).length, 0);
  },
);

for (const source of ['internal', 'token'] as const) {
  test(
    `${source} input cannot create a background teammate task`,
    { timeout: 30_000 },
    async (t) => {
      const f = await fixture(t);
      const pa = f.runtime.createBot({ name: 'PA', instructions: 'Test teammate.' }, 'owner');
      f.script.parent = (call) =>
        call.step === 0
          ? {
              tool: ['message_bot', { bot: pa.id, message: 'Background work', mode: 'background' }],
            }
          : { text: 'Refused.' };
      await (
        await f.runtime.submit(
          f.desk.id,
          'Ask PA',
          `unsupported-${source}`,
          null,
          source === 'internal'
            ? { source: 'internal', account: 'owner' }
            : { source: 'owner', words: 'token', tokenName: 'test', account: 'owner' },
        )
      ).wait(ctx);
      assert.equal(tasks(f).length, 0);
      assert.match(
        (await toolResults(f.runtime, f.desk.id, 'message_bot')).join('\n'),
        /direct private person request/,
      );
    },
  );
}

for (const changed of ['grant', 'scope', 'mandate'] as const) {
  test(
    `a background teammate cancels before further provider work after ${changed} authority changes`,
    { timeout: 30_000 },
    async (t) => {
      const f = await fixture(t),
        gate = deferred();
      t.after(() => gate.resolve());
      const pa = f.runtime.createBot({ name: 'PA', instructions: 'Test teammate.' }, 'owner');
      const grant = (botId: string) =>
        f.runtime.policy.grantCapability({
          account: 'owner',
          botId,
          sink: 'net.read',
          scope: { hosts: [`${botId}.example.com`], methods: ['GET'] },
          dataClass: 'private',
          expiresAt: Date.now() + 600_000,
          createdBy: 'owner',
        });
      const own = grant(pa.id),
        callers = grant(f.bot.id);
      f.script.parent = (call) =>
        /Authority child task/.test(call.input) && call.step === 0
          ? { wait: gate.promise, then: { tool: ['calculate', { expression: '6*7' }] } }
          : /Botroom \(automatic|Botroom teammate result/.test(call.input)
            ? { text: 'The teammate task stopped.' }
            : call.step === 0
              ? {
                  tool: [
                    'message_bot',
                    { bot: pa.id, message: 'Authority child task', mode: 'background' },
                  ],
                }
              : { text: 'Waiting for PA.' };
      await f.send('Ask PA');
      assert.ok(await until(() => !!tasks(f)[0]?.childChatId));
      const row = tasks(f)[0];
      assert.ok(row?.childChatId);
      assert.ok(await until(() => !!f.runtime.store.run(row.childChatId!)));
      const authority = JSON.parse(row.authorityJson ?? 'null');
      assert.deepEqual(authority.grants, [own.id]);
      assert.ok(!authority.grants.includes(callers.id));
      if (changed === 'grant') {
        const later = f.runtime.policy.grantCapability({
          account: 'owner',
          botId: pa.id,
          sink: 'net.read',
          scope: { hosts: ['later.example.com'], methods: ['GET'] },
          dataClass: 'private',
          expiresAt: Date.now() + 600_000,
          createdBy: 'owner',
        });
        const crossing = f.runtime.policy.decideCrossing(
          {
            chatId: row.childChatId,
            botId: pa.id,
            requester: 'owner',
            workItem: row.rootRunId,
            labels: JSON.stringify({ integrity: 'untrusted', confidentiality: 'private' }),
          },
          {
            sink: 'net.read',
            hosts: ['later.example.com'],
            method: 'GET',
            url: 'https://later.example.com/a',
            capabilityId: later.id,
          },
          [f.bot.id, pa.id],
          null,
          null,
        );
        assert.equal(
          crossing.decision,
          'deny',
          'the downstream decider cannot carry a capability granted after task creation',
        );
        const permitted = f.runtime.policy.decideCrossing(
          {
            chatId: row.childChatId,
            botId: pa.id,
            requester: 'owner',
            workItem: row.rootRunId,
            labels: JSON.stringify({ integrity: 'untrusted', confidentiality: 'private' }),
          },
          {
            sink: 'net.read',
            hosts: [`${pa.id}.example.com`],
            method: 'GET',
            url: `https://${pa.id}.example.com/a`,
            capabilityId: own.id,
          },
          [f.bot.id, pa.id],
          null,
          null,
        );
        assert.equal(permitted.decision, 'allow', 'the original own capability still works');
      }
      const providersBefore = f.log.filter((call) =>
        /Authority child task/.test(call.input),
      ).length;
      if (changed === 'grant') f.runtime.policy.revokeCapability({ id: own.id, account: 'owner' });
      if (changed === 'scope')
        f.runtime.privacy.audit('owner', 'chat', f.desk.id, 'shared', 'test');
      if (changed === 'mandate')
        f.runtime.store.db
          .prepare(`INSERT INTO work_mandates(workItemId,rootRunId,chatId,botId,account,cardId,spendLimitMicros,endsAt,approvedAt)
      VALUES (?,?,?,?,?,?,?,?,?)`)
          .run(
            'fixture-goal',
            row.rootRunId,
            f.desk.id,
            f.bot.id,
            'owner',
            'fixture-card',
            1_000_000,
            Date.now() - 1,
            Date.now() - 2000,
          );
      assert.ok(await until(() => tasks(f)[0]?.status === 'cancelled'));
      assert.ok(await until(() => !f.runtime.store.run(row.childChatId!)));
      assert.ok(
        await until(async () =>
          (await f.runtime.snapshot(f.desk.id, 'owner')).chats.some(
            (chat) => chat.id === row.childChatId && !chat.busy,
          ),
        ),
      );
      gate.resolve();
      const results = (await f.runtime.monitor(row.childChatId)).entries
        .flatMap((entry) => entry.model ?? [])
        .filter((message) => message.role === 'toolResult');
      assert.equal(
        results.length,
        0,
        'cancellation prevents the proposed calculation from being attempted',
      );
      assert.equal(
        f.log.filter((call) => /Authority child task/.test(call.input)).length,
        providersBefore,
        'no further child provider request starts after authority changes',
      );
      assert.equal(
        runsOf(f.runtime, f.desk.id).filter((run) => run.requestId.startsWith('delegate-result-'))
          .length,
        0,
      );
    },
  );
}

test(
  'a teammate waiting for an answer stays outstanding, then resumes the same task after the caller deadline',
  { timeout: 30_000 },
  async (t) => {
    const f = await fixture(t);
    const pa = f.runtime.createBot({ name: 'PA', instructions: 'Test teammate.' }, 'owner');
    f.script.parent = (call) =>
      /Intent answer result/.test(call.input)
        ? call.step === 0
          ? { tool: ['calculate', { expression: '6*7' }] }
          : { text: 'The Tuesday plan is 42.' }
        : /Child needs a day/.test(call.input)
          ? call.step === 0
            ? {
                tool: [
                  'ask_user',
                  {
                    questions: [{ question: 'Which day?', options: ['Tuesday'] }],
                    kind: 'decision',
                    tried: ['Only the person can choose'],
                  },
                ],
              }
            : { text: 'Waiting for the day.' }
          : /Botroom teammate result/.test(call.input)
            ? { text: 'Here is the Tuesday plan.' }
            : call.step === 0
              ? {
                  tool: [
                    'message_bot',
                    { bot: pa.id, message: 'Child needs a day', mode: 'background' },
                  ],
                }
              : { text: 'PA is working.' };
    shortenNextRoot(f.runtime, (id) => id === f.desk.id, 1200);
    await f.send('Ask PA');
    assert.ok(await until(() => !!tasks(f)[0]?.childChatId));
    const row = tasks(f)[0];
    assert.ok(row?.childChatId);
    const childId = row.childChatId;
    assert.ok(
      await until(() =>
        f.runtime.interactions.list(childId).some((card) => card.status === 'pending'),
      ),
    );
    assert.ok(await until(() => !f.runtime.store.run(childId)));
    assert.equal(
      tasks(f)[0]?.resultJson,
      null,
      'an unanswered child question is not the final result',
    );
    const root = runsOf(f.runtime, f.desk.id).find((run) => run.id === row.rootRunId);
    assert.ok(root);
    assert.ok(await until(() => Date.now() > root.deadline));
    const card = f.runtime.interactions
      .list(childId)
      .find((question) => question.status === 'pending');
    assert.ok(card);
    f.runtime.interactions.updateQuestion({
      id: card.id,
      chatId: childId,
      fingerprint: card.fingerprint,
      expectedRevision: card.revision,
      action: 'answer',
      answer: 'Tuesday',
    });
    assert.ok(await until(() => !!tasks(f)[0]?.resultJson));
    assert.match(tasks(f)[0]?.resultJson ?? '', /Tuesday plan is 42/);
    assert.ok(
      await until(
        () =>
          !!f.runtime.store.db
            .prepare(
              "SELECT 1 FROM delivery_receipts WHERE source='delegate' AND sourceId=? AND result='delivered'",
            )
            .get(row.requestId),
      ),
    );
    assert.ok(runsOf(f.runtime, childId).length >= 2);
  },
);

for (const deferredWake of [false, true]) {
  test(
    `a teammate's explicit continue starts its own next slice${deferredWake ? ' after its durable wake time' : ''}`,
    { timeout: 30_000 },
    async (t) => {
      const f = await fixture(t);
      let scopedCapability: string | null = null;
      let wakeAt = 0;
      const pa = f.runtime.createBot({ name: 'PA', instructions: 'Test teammate.' }, 'owner');
      f.script.parent = (call) =>
        /Botroom slice/.test(call.input)
          ? call.step === 0
            ? { tool: ['calculate', { expression: '6*7' }] }
            : { text: 'The final plan is 42.' }
          : /Child explicit continue/.test(call.input)
            ? call.step === 0
              ? {
                  tool: [
                    'run_outcome',
                    {
                      outcome: 'continue',
                      reason: 'The plan needs a checked total.',
                      nextAction: 'Calculate six times seven.',
                      ...(deferredWake ? { wakeAt: (wakeAt = Date.now() + 2000) } : {}),
                    },
                  ],
                }
              : { text: 'The plan is still in progress.' }
            : /Botroom teammate result/.test(call.input)
              ? { text: 'The final plan is 42.' }
              : call.step === 0
                ? {
                    tool: [
                      'message_bot',
                      { bot: pa.id, message: 'Child explicit continue', mode: 'background' },
                    ],
                  }
                : { text: 'PA is working.' };
      await f.send('Ask PA');
      if (deferredWake) {
        assert.ok(
          await until(() => {
            const pending = tasks(f)[0];
            return (
              !!pending?.childChatId &&
              runsOf(f.runtime, pending.childChatId).some((run) => run.status === 'completed')
            );
          }),
        );
        const pending = tasks(f)[0];
        assert.ok(pending);
        const capability = f.runtime.policy.grantCapability({
          account: 'owner',
          botId: pa.id,
          sink: 'net.read',
          scope: { hosts: ['waiting.example.com'], methods: ['GET'], workItem: pending.rootRunId },
          dataClass: 'private',
          expiresAt: Date.now() + 60_000,
          createdBy: 'owner',
        });
        scopedCapability = capability.id;
        f.runtime.policy.endIdleTasks();
        f.runtime.policy.endIdleTasks();
        assert.equal(
          f.runtime.policy.capability(capability.id)?.revokedAt,
          null,
          'a waiting child keeps the original request open for the idle-capability sweep',
        );
      }
      assert.ok(await until(() => !!tasks(f)[0]?.resultJson));
      const row = tasks(f)[0];
      assert.ok(row?.childChatId);
      assert.match(row.resultJson ?? '', /final plan is 42/);
      const slices = runsOf(f.runtime, row.childChatId);
      assert.equal(slices.length, 2);
      assert.ok(slices[1]!.created >= wakeAt, 'the next slice waits for its wake time');
      assert.ok(slices.every((run) => run.rootRunId === row.rootRunId));
      assert.ok(
        (await toolResults(f.runtime, row.childChatId, 'calculate')).some((result) =>
          /42/.test(result),
        ),
      );
      if (scopedCapability) {
        assert.ok(
          await until(() =>
            runsOf(f.runtime, f.desk.id).some(
              (run) => run.requestId === `delegate-result-${row.id}` && run.status === 'completed',
            ),
          ),
        );
        f.runtime.policy.endIdleTasks();
        f.runtime.policy.endIdleTasks();
        assert.ok(
          f.runtime.policy.capability(scopedCapability)?.revokedAt,
          'task-scoped capability retirement resumes after the result settles',
        );
      }
    },
  );
}
