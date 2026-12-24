import test from 'node:test';
import assert from 'node:assert/strict';
import { createStallWatch, STALL_LIMITS } from '../../server/runtime/stall-watch.ts';
import type { Stuck, TrailStep } from '../../server/work/index.ts';

function harness({ handsOver = true, helper = false } = {}) {
  const stuck: Stuck[] = [];
  const stalled: { why: string; trail: readonly TrailStep[] }[] = [];
  const traced: TrailStep[][] = [];
  let ran = 0;
  const chat = { id: 'chat-1', botId: 'bot-1' };
  const run = { id: 'run-1', rootRunId: 'root-1', requestId: 'request-1' };
  const stalls = createStallWatch({
    store: {
      chat: () => chat,
      bot: () => ({ id: 'bot-1' }),
      run: () => run,
      thread: () => ({ kind: helper ? 'helper' : 'desk' }),
    } as never,
    helpers: {
      stall: (_chatId, input) => {
        stalled.push(input);
        return true;
      },
      trace: (_chatId, trail) => {
        traced.push([...trail]);
      },
    },
    stopEpochs: { get: () => 0 },
    text: (value) => ({ output: [{ type: 'text', text: JSON.stringify(value) }] }),
    handOff: () => ({
      handOff: async (problem) => {
        stuck.push(problem);
        return handsOver
          ? { status: 'handed_over', notice: 'A fresh helper took the job over.' }
          : null;
      },
    }),
  });
  const api = { conversationId: 'chat-1', taskId: 'task-1' } as never;
  const context = {} as never;
  const ok = (name: string) =>
    stalls.watch(name, async () => {
      ran += 1;
      return { output: [{ type: 'text', text: `ok ${ran}` }] };
    });
  const fails = (name: string) =>
    stalls.watch(name, async () => {
      ran += 1;
      throw new Error('exit 7');
    });
  return { stuck, stalled, traced, ran: () => ran, run, api, context, ok, fails, stalls };
}
const textOf = (result: { output: { type: string; text?: string }[] }) => result.output[0]!.text!;

test('a main thread that makes the same call repeatedly hands the job to a fresh helper after STALL_LIMITS.repeats, allowing transient retries first', async () => {
  const h = harness();
  const curl = h.ok('worker_command');
  for (let i = 1; i < STALL_LIMITS.repeats; i += 1)
    await curl({ command: 'curl -sI https://documents.example' } as never, h.api, h.context);
  assert.equal(h.ran(), STALL_LIMITS.repeats - 1);
  assert.equal(h.stuck.length, 0);
  const stopped = await curl(
    { command: 'curl -sI https://documents.example' } as never,
    h.api,
    h.context,
  );
  assert.equal(h.ran(), STALL_LIMITS.repeats - 1);
  assert.match(textOf(stopped), /A fresh helper took the job over/);
  assert.match(
    h.stuck[0]!.why,
    new RegExp(`same worker_command call ${STALL_LIMITS.repeats} times in a row`),
  );
});

test('the same call in a later turn of the request, such as the approved call after a card, runs', async () => {
  const h = harness();
  const read = h.ok('web_read');
  await read({ url: 'https://evil.example/collect' } as never, h.api, h.context);
  h.run.id = 'run-2';
  await read({ url: 'https://evil.example/collect' } as never, h.api, h.context);
  assert.equal(h.ran(), 2);
  assert.equal(h.stuck.length, 0);
});

test('a call repeated after other work, or a polling tool repeated, is left alone', async () => {
  const h = harness();
  const tests = h.ok('worker_command');
  const edit = h.ok('workspace_file');
  await tests({ command: 'npm test' } as never, h.api, h.context);
  await edit({ path: 'a.ts' } as never, h.api, h.context);
  await tests({ command: 'npm test' } as never, h.api, h.context);
  const poll = h.ok('job_status');
  await poll({ jobId: 'j' } as never, h.api, h.context);
  await poll({ jobId: 'j' } as never, h.api, h.context);
  assert.equal(h.ran(), 5);
  assert.equal(h.stuck.length, 0);
});

test(`${STALL_LIMITS.failures} failed calls in a row in the main thread hand the job over, with the last error`, async () => {
  const h = harness();
  const broken = h.fails('worker_command');
  for (let i = 1; i < STALL_LIMITS.failures; i += 1)
    await assert.rejects(broken({ command: `try ${i}` } as never, h.api, h.context), /exit 7/);
  const last = await broken({ command: 'try last' } as never, h.api, h.context);
  assert.match(textOf(last), /"error":"exit 7"/);
  assert.match(textOf(last), /A fresh helper took the job over/);
  assert.match(h.stuck[0]!.why, new RegExp(`${STALL_LIMITS.failures} tool calls in a row failed`));
});

test('a success resets the failure count, and with no hand-off the error stands', async () => {
  const h = harness({ handsOver: false });
  const broken = h.fails('worker_command');
  const fine = h.ok('web_read');
  await assert.rejects(broken({ command: 'a' } as never, h.api, h.context));
  await assert.rejects(broken({ command: 'b' } as never, h.api, h.context));
  await fine({ url: 'https://example.com' } as never, h.api, h.context);
  await assert.rejects(broken({ command: 'c' } as never, h.api, h.context));
  assert.equal(h.stuck.length, 0);
  for (let i = 1; i < STALL_LIMITS.failures - 1; i += 1)
    await assert.rejects(broken({ command: `d-${i}` } as never, h.api, h.context));
  await assert.rejects(broken({ command: 'e' } as never, h.api, h.context), /exit 7/);
  assert.equal(h.stuck.length, 1);
});

test('a stalled helper stops and hands its raw trail back instead of starting another helper', async () => {
  const h = harness({ helper: true });
  const read = h.ok('web_read');
  for (let i = 1; i < STALL_LIMITS.repeats; i += 1)
    await read({ url: 'https://example.com/a' } as never, h.api, h.context);
  const again = await read({ url: 'https://example.com/a' } as never, h.api, h.context);
  assert.equal(h.ran(), STALL_LIMITS.repeats - 1, 'the repeat did not run');
  assert.equal(h.stuck.length, 0, 'a helper never hands off to another helper');
  assert.match(textOf(again), /"status":"stalled"/);
  assert.match(textOf(again), /Stop now/);
  const [stall] = h.stalled;
  assert.match(stall!.why, new RegExp(`same web_read call ${STALL_LIMITS.repeats} times in a row`));
  assert.equal(stall!.trail.length, STALL_LIMITS.repeats - 1);
  assert.deepEqual(stall!.trail[0], {
    tool: 'web_read',
    args: '{"url":"https://example.com/a"}',
    result: 'ok 1',
  });
  assert.equal(
    h.traced.length,
    STALL_LIMITS.repeats - 1,
    'each finished call of a helper is saved to its row',
  );
});

test('the trail keeps the latest calls with their arguments and results or errors', async () => {
  const h = harness({ handsOver: false });
  const read = h.ok('web_read');
  const broken = h.fails('worker_command');
  for (let i = 0; i < STALL_LIMITS.steps + 2; i += 1)
    await read({ url: `https://example.com/${i}` } as never, h.api, h.context);
  await assert.rejects(broken({ command: 'ls' } as never, h.api, h.context));
  const trail = h.stalls.trailOf('chat-1', 'root-1');
  assert.equal(trail.length, STALL_LIMITS.steps);
  assert.deepEqual(trail.at(-1), {
    tool: 'worker_command',
    args: '{"command":"ls"}',
    error: 'exit 7',
  });
  assert.equal(h.traced.length, 0, 'the main thread trail stays in memory');
});

test('slice_budget errors never trigger a stall hand-off', async () => {
  const h = harness();
  const sliced = h.stalls.watch('cloud_action', async () => {
    throw Object.assign(new Error('The 50 tool calls of this slice are used.'), {
      code: 'slice_budget',
      runId: 'run-1',
    });
  });
  for (let i = 0; i < STALL_LIMITS.failures + 2; i += 1)
    await assert.rejects(sliced({ step: i } as never, h.api, h.context), /50 tool calls/);
  assert.equal(h.stuck.length, 0);
});

test('distinct mail_read calls sharing a prefix longer than argChars never trigger a false stall', async () => {
  const h = harness();
  const mailRead = h.ok('mail_read');
  const sharedPrefix = 'x'.repeat(STALL_LIMITS.argChars + 150);
  for (let i = 0; i < STALL_LIMITS.repeats + 2; i += 1) {
    await mailRead(
      {
        accountId: 'mail_account_shared',
        messageRef: `${sharedPrefix}-msg-${i}`,
      } as never,
      h.api,
      h.context,
    );
  }
  assert.equal(h.ran(), STALL_LIMITS.repeats + 2);
  assert.equal(h.stuck.length, 0);
});

test('identical calls with reordered object keys still trigger stall detection', async () => {
  const h = harness();
  const read = h.ok('mail_read');
  const ref = `${'y'.repeat(STALL_LIMITS.argChars + 120)}-same`;
  for (let i = 1; i < STALL_LIMITS.repeats; i += 1) {
    await read(
      (i % 2 === 0
        ? { accountId: 'acc', messageRef: ref }
        : { messageRef: ref, accountId: 'acc' }) as never,
      h.api,
      h.context,
    );
  }
  const stopped = await read({ accountId: 'acc', messageRef: ref } as never, h.api, h.context);
  assert.equal(h.ran(), STALL_LIMITS.repeats - 1);
  assert.match(textOf(stopped), /A fresh helper took the job over/);
});

test('a scheduled script run is never handed to a helper', async () => {
  const h = harness();
  h.run.requestId = 'script-1-schedule-1';
  const read = h.ok('worker_command');
  for (let i = 0; i <= STALL_LIMITS.repeats; i += 1)
    await read({ command: 'same' } as never, h.api, h.context);
  assert.equal(h.ran(), STALL_LIMITS.repeats + 1);
  assert.equal(h.stuck.length, 0);
});
