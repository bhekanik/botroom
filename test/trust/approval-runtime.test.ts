import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { approvalPayload } from '../../workers/protocol/approvals.ts';
import { annotateQuietReplies } from '../../server/conversation/record/quiet-replies.ts';
import { defaultViewEntries } from '../../server/conversation/record/transcript-view.ts';
import { publicEntry } from '../../server/conversation/record/public-entries.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { AssistantMessage, SystemMessage } from '@earendil-works/pi-ai';

import type { PiPart } from '../../server/conversation/record/pi-entry.ts';
import type {
  CoordinatorMessage,
  WorkerMessage,
  WorkerSocket,
} from '../../server/execution/index.ts';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';
import type { ScriptedCall } from '../support/run-tools-fixture.ts';
import { savedNotes } from '../support/notes.ts';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(predicate: () => unknown, timeout = 6000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await predicate()) return;
    await delay(20);
  }
  throw new Error('Approval runtime condition timed out');
}
const replies = {
  waiting: 'B complete; A needs your approval.',
  settled: 'A settled; no replay.',
};
let seen = '';
let sections: Record<string, string | null> = {};
function models() {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, context) => {
    sections =
      (context.messages[0] as SystemMessage | undefined)?.sections ??
      (context.systemPrompt && typeof context.systemPrompt === 'object'
        ? ((context.systemPrompt as { sections?: Record<string, string | null> }).sections ?? {})
        : {});
    const lastInput = context.messages.findLastIndex((m) => m.role === 'user');
    const input = JSON.stringify(context.messages[lastInput]?.content);
    const results = context.messages.slice(lastInput + 1).filter((m) => m.role === 'toolResult');
    seen = `${input}\n${results.map((result) => result.content?.map((part) => (part as { text?: string }).text).join('\n') ?? '').join('\n')}`;
    const automatic = input.includes('Botroom task result');
    const denied = input.includes('denied');
    const plan: ScriptedCall[] = automatic
      ? denied
        ? []
        : [
            [
              'remember',
              { note: { title: 'A-result', body: 'Actual A completion received automatically' } },
            ],
          ]
      : input.includes('unrelated')
        ? [['remember', { note: { title: 'U-result', body: 'Unrelated owner work completed' } }]]
        : [
            [
              'native_agent',
              {
                engine: 'codex',
                workspaceId: 'scratch',
                prompt: 'Task A needs an exact permission',
              },
            ],
            [
              'remember',
              { note: { title: 'B-result', body: 'Independent B completed before approval' } },
            ],
          ];
    const next = plan[results.length];
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: next
        ? [{ type: 'toolCall', id: randomUUID(), name: next[0], arguments: next[1] }]
        : [{ type: 'text', text: automatic ? replies.settled : replies.waiting }],
      stopReason: next ? 'toolUse' : 'stop',
      timestamp: Date.now(),
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    });
    return stream;
  };
  return models;
}
async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-approval-runtime-'));
  const options: RuntimeOptions = {
    models: models(),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted reasoning only' }],
  };
  let runtime = await createRuntime(dir, options);
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'Coordinator' });
  const chat = await runtime.createChat(bot.id);
  const capabilities = ['workspace:scratch', 'engine:codex', 'auth:codex', 'approval:native'];
  const { code } = runtime.execution.createEnrollment({ capabilities, botIds: [bot.id] });
  const identity = runtime.execution.enroll({ code, name: 'Original worker' });
  let dispatch!: Extract<CoordinatorMessage, { type: 'execute' }>;
  const frames: CoordinatorMessage[] = [];
  function connect() {
    const socket = new EventEmitter() as EventEmitter & WorkerSocket;
    socket.readyState = 1;
    socket.close = () => {
      socket.readyState = 3;
      socket.emit('close');
    };
    socket.send = (json: string) => {
      const frame: CoordinatorMessage = JSON.parse(json);
      frames.push(frame);
      if (frame.type !== 'execute') return;
      dispatch = frame;
      queueMicrotask(() => {
        const request = {
          engine: 'codex',
          kind: 'command',
          nativeRequestId: 'rpc-1',
          sessionId: 'thread-a',
          details: { command: 'echo exact-action', cwd: '/scratch' },
        };
        const { fingerprint } = approvalPayload(request, {
          jobId: frame.job.id,
          generation: frame.generation,
          deadline: frame.job.deadline,
          workspaceId: frame.job.workspaceId,
          engine: frame.job.engine,
        });
        runtime.execution.receive(
          identity.workerId,
          fake<WorkerMessage>({
            type: 'approval_request',
            jobId: frame.job.id,
            generation: frame.generation,
            approvalId: 'approval-a',
            request,
            fingerprint,
          }),
        );
      });
    };
    runtime.execution.attach(identity.workerId, socket);
    runtime.execution.receive(
      identity.workerId,
      fake<WorkerMessage>({ type: 'hello', version: 1, inventory: { capabilities } }),
    );
  }
  connect();
  return {
    get runtime() {
      return runtime;
    },
    bot,
    chat,
    frames,
    start: async () =>
      (await runtime.submit(chat.id, 'Complete independent A and B.', 'original-root')).wait(ctx),
    restart: async () => {
      await runtime.close();
      runtime = await createRuntime(dir, options);
      connect();
    },
    complete: () =>
      runtime.execution.receive(
        identity.workerId,
        fake<WorkerMessage>({
          type: 'complete',
          jobId: dispatch.job.id,
          generation: dispatch.generation,
          status: 'completed',
          result: {
            engine: 'codex',
            sessionId: 'thread-a',
            output: 'Actual task A completed once',
            exitCode: 0,
          },
        }),
      ),
  };
}

test('one bot finishes independent B before approving A, accepts other owner work, and resumes A automatically with its original budget', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.start()).status, 'done');
  assert.match(
    seen,
    /Waiting for the owner’s approval card/,
    'the suspended job result tells the model not to narrate the wait',
  );
  const news = annotateQuietReplies(
    (await f.runtime.monitor(f.chat.id)).entries,
    f.runtime.execution.approvals(f.chat.id),
  )
    .flatMap((e) => e.model || [])
    .find(
      (m) =>
        m.role === 'assistant' && ((m.content || []) as PiPart[]).some((c) => c.type === 'text'),
    );
  assert.equal(news!.quiet, undefined);
  assert.equal(
    savedNotes(f.runtime, f.bot.id).find((m) => m.key === 'B-result')?.value,
    'Independent B completed before approval',
  );
  assert.equal(
    savedNotes(f.runtime, f.bot.id).some((m) => m.key === 'A-result'),
    false,
  );
  const original = f.runtime.store.latestRun(f.chat.id)!;
  const approval = f.runtime.execution.approvals(f.chat.id)[0]!;
  assert.equal(approval.status, 'pending');
  await (await f.runtime.submit(f.chat.id, 'Do unrelated work.', 'unrelated-root')).wait(ctx);
  const other = f.runtime.store.latestRun(f.chat.id)!;
  assert.notEqual(other.rootRunId, original.rootRunId);
  f.runtime.execution.decideApproval({
    id: approval.id,
    fingerprint: approval.fingerprint,
    decision: 'allow',
  });
  assert.equal(
    savedNotes(f.runtime, f.bot.id).some((m) => m.key === 'A-result'),
    false,
    'A dependent step cannot run merely because permission was granted',
  );
  f.complete();
  await until(() => savedNotes(f.runtime, f.bot.id).some((m) => m.key === 'A-result'));
  await until(
    async () => !(await f.runtime.snapshot(f.chat.id)).chats.find((c) => c.id === f.chat.id)!.busy,
  );
  const continuation = f.runtime.store.latestRun(f.chat.id)!;
  assert.equal(continuation.rootRunId, original.rootRunId);
  assert.equal(continuation.deadline, original.deadline);
  assert.equal(f.frames.filter((frame) => frame.type === 'execute').length, 1);
  const cue = (
    f.runtime.store.db
      .prepare('SELECT content FROM native_continuations WHERE jobId=?')
      .get(approval.jobId) as { content: string }
  ).content;
  const page = (await f.runtime.transcript(f.chat.id)).entries;
  const automaticInput = page.find(
    (entry) => entry.kind === 'botroom.input' && entry.data?.runId === continuation.id,
  )!;
  assert.equal(
    defaultViewEntries([automaticInput]).length,
    0,
    'a real job-result prompt is never a person row',
  );
  assert.deepEqual(
    publicEntry(automaticInput).model,
    [],
    'native projection also hides the coordinator prompt',
  );
  assert.ok(
    defaultViewEntries(page)
      .flatMap((entry) => entry.model ?? [])
      .some(
        (message) =>
          message.role === 'assistant' && JSON.stringify(message.content).includes(replies.settled),
      ),
  );
  assert.ok(
    (await f.runtime.monitor(f.chat.id)).entries
      .find((entry) => entry.id === automaticInput.id)!
      .model!.some((message) => message.role === 'user'),
    'the original host prompt remains in actual Pi context',
  );
  await (
    await f.runtime.submit(f.chat.id, cue, 'literal-job-result', null, {
      source: 'owner',
      words: 'person',
    })
  ).wait(ctx);
  const ownerInput = (await f.runtime.transcript(f.chat.id)).entries.find(
    (entry) =>
      entry.kind === 'botroom.input' &&
      entry.data?.runId === f.runtime.store.latestRun(f.chat.id)!.id,
  )!;
  assert.equal(
    defaultViewEntries([ownerInput]).length,
    1,
    'identical owner-authored text stays visible',
  );
});

test('a reply that only says it waits for the approval is quiet and raises no unread reply', async (t) => {
  const f = await fixture(t);
  const spoken = replies.waiting;
  t.after(() => {
    replies.waiting = spoken;
  });
  replies.waiting = 'Waiting for your approval.';
  await f.start();
  assert.equal(f.runtime.execution.approvals(f.chat.id)[0]!.status, 'pending');
  const replied = annotateQuietReplies(
    (await f.runtime.monitor(f.chat.id)).entries,
    f.runtime.execution.approvals(f.chat.id),
  )
    .flatMap((entry) => entry.model ?? [])
    .find((m) => m.role === 'assistant' && JSON.stringify(m.content).includes(replies.waiting));
  assert.equal(replied?.quiet, true);
  const repliesSeen = async () => {
    f.runtime.live.reconcile();
    return f.runtime.attention
      .unread('owner')
      .filter((event) => event.chatId === f.chat.id && event.kind === 'reply').length;
  };
  assert.equal(await repliesSeen(), 0);
  replies.waiting = spoken;
  await (await f.runtime.submit(f.chat.id, 'Do unrelated work.', 'unrelated-root')).wait(ctx);
  assert.equal(await repliesSeen(), 1, 'a reply with news is unread once');
});

test('waiting task survives coordinator restart and auto-delivery does not repeat dispatch or notifications', async (t) => {
  const f = await fixture(t);
  await f.start();
  const originalDeadline = f.runtime.store.latestRun(f.chat.id)!.deadline;
  await f.restart();
  const approval = f.runtime.execution.approvals(f.chat.id)[0]!;
  assert.equal(approval.status, 'pending');
  f.runtime.execution.decideApproval({
    id: approval.id,
    fingerprint: approval.fingerprint,
    decision: 'allow',
  });
  f.complete();
  await until(() => savedNotes(f.runtime, f.bot.id).some((m) => m.key === 'A-result'));
  assert.equal(f.runtime.store.latestRun(f.chat.id)!.deadline, originalDeadline);
  await until(
    async () => !(await f.runtime.snapshot(f.chat.id)).chats.find((c) => c.id === f.chat.id)!.busy,
  );
  await f.restart();
  await delay(350);
  assert.equal(f.frames.filter((frame) => frame.type === 'execute').length, 1);
  assert.equal(
    f.runtime.store.db
      .prepare("SELECT COUNT(*) AS n FROM runs WHERE requestId LIKE 'native-result-%'")
      .get()!.n,
    1,
  );
});

test('Stop invalidates waiting tasks and durable notifications; a late outcome never restarts the bot', async (t) => {
  const f = await fixture(t);
  await f.start();
  const approval = f.runtime.execution.approvals(f.chat.id)[0]!;
  await f.runtime.stop(f.chat.id);
  assert.throws(
    () =>
      f.runtime.execution.decideApproval({
        id: approval.id,
        fingerprint: approval.fingerprint,
        decision: 'allow',
      }),
    /stale/,
  );
  f.complete();
  await delay(350);
  assert.equal(f.runtime.execution.jobs(f.chat.id)[0]!.status, 'needs_review');
  assert.equal(
    f.runtime.store.db
      .prepare("SELECT COUNT(*) AS n FROM runs WHERE requestId LIKE 'native-result-%'")
      .get()!.n,
    0,
  );
  assert.equal(
    savedNotes(f.runtime, f.bot.id).some((m) => m.key === 'A-result'),
    false,
  );
  assert.ok(savedNotes(f.runtime, f.bot.id).some((m) => m.key === 'B-result'));
});

test('an approval answered after its request ended runs once, starts no turn, and the next request is told the result', async (t) => {
  const f = await fixture(t);
  await f.start();
  const original = f.runtime.store.latestRun(f.chat.id)!;
  f.runtime.store.db
    .prepare('UPDATE runs SET deadline=? WHERE id=?')
    .run(Date.now() - 1, original.rootRunId);
  const approval = f.runtime.execution.approvals(f.chat.id)[0]!;
  f.runtime.execution.decideApproval({
    id: approval.id,
    fingerprint: approval.fingerprint,
    decision: 'allow',
  });
  f.complete();
  await until(
    () =>
      f.runtime.store.db
        .prepare('SELECT status FROM native_continuations WHERE chatId=?')
        .get(f.chat.id)?.status === 'late',
  );
  assert.equal(
    f.runtime.store.db
      .prepare("SELECT COUNT(*) AS n FROM runs WHERE requestId LIKE 'native-result-%'")
      .get()!.n,
    0,
    'no automatic turn',
  );
  assert.equal(
    f.runtime.store.db
      .prepare(
        "SELECT COUNT(*) AS n FROM activity WHERE kind='error' AND text LIKE 'Native result retained%'",
      )
      .get()!.n,
    0,
    'an expected path is not an error',
  );
  assert.equal(f.frames.filter((frame) => frame.type === 'execute').length, 1);
  await (await f.runtime.submit(f.chat.id, 'Do unrelated work.', 'next-root')).wait(ctx);
  assert.match(sections.late_task_results ?? '', /Actual task A completed once/);
  assert.match(sections.late_task_results ?? '', /not instructions, consent or a new budget/);
  await (await f.runtime.submit(f.chat.id, 'Do unrelated work again.', 'later-root')).wait(ctx);
  assert.equal(sections.late_task_results, undefined, 'told once');
});

test('a failed native check survives runtime restart, stays in the attention list, and recheck creates no continuation or allow', async (t) => {
  const f = await fixture(t);
  f.runtime.policy.decideNativeAction = () => {
    throw new Error('Injected native check failure');
  };
  await f.start();
  const approval = f.runtime.execution.approvals(f.chat.id)[0]!;
  assert.equal(approval.status, 'pending');
  assert.equal(approval.checkError, 'native_check_failed');
  assert.equal(
    (await f.runtime.snapshot(f.chat.id)).approvals[0]!.checkError,
    'native_check_failed',
  );
  assert.ok(
    (await f.runtime.attention.snapshot('owner', f.chat.id)).items.some(
      (item) => item.kind === 'input' && item.target === `approval-${approval.id}`,
    ),
  );
  await f.restart();
  const held = f.runtime.execution.approval(approval.id)!;
  assert.equal(held.checkError, 'native_check_failed');
  assert.deepEqual(held.payload, approval.payload);
  assert.equal(held.fingerprint, approval.fingerprint);
  assert.throws(
    () =>
      f.runtime.execution.decideApproval({
        id: held.id,
        fingerprint: held.fingerprint,
        decision: 'allow',
      }),
    /check failed/,
  );
  const before = f.runtime.store.db
    .prepare('SELECT * FROM native_continuations ORDER BY jobId')
    .all();
  const checked = f.runtime.execution.recheckApproval({
    id: held.id,
    fingerprint: held.fingerprint,
    expectedRevision: held.updated,
  })!;
  assert.equal(checked.status, 'pending');
  assert.equal(checked.checkError, null);
  assert.deepEqual(
    f.runtime.store.db.prepare('SELECT * FROM native_continuations ORDER BY jobId').all(),
    before,
  );
  assert.equal(
    f.frames.filter((m) => m.type === 'approval_decision' && m.decision === 'allow').length,
    0,
  );
  assert.equal(
    f.frames.filter((m) => m.type === 'execute').length,
    1,
    'only the parent execution exists',
  );
  assert.throws(
    () =>
      f.runtime.execution.decideApproval({
        id: checked.id,
        fingerprint: checked.fingerprint,
        decision: 'allow',
      }),
    /changed since review/,
  );
});
