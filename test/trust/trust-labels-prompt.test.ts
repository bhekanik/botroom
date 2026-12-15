import test, { after } from 'node:test';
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
import { stream as responsesStream } from '@earendil-works/pi-ai/api/openai-responses';
import { createRuntime } from '../../server/runtime/compose.ts';
import { fake } from '../support/fake.ts';
import type {
  Api,
  AssistantMessage,
  Context,
  Model,
  SystemMessage,
  TranscriptContext,
} from '@earendil-works/pi-ai';

import type { CoordinatorMessage, WorkerMessage } from '../../server/execution/index.ts';
import type { ScriptedCall } from '../support/run-tools-fixture.ts';

type WireBody = { instructions?: string; tools?: unknown[]; input: { role?: string }[] };
type ModelRequest = { context: Context; wire: Promise<WireBody | null> };

class Socket extends EventEmitter {
  declare readyState: number;
  constructor() {
    super();
    this.readyState = 1;
  }
  send(data: string): void;
  send() {}
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}

async function wireBody(model: Model<Api>, context: Context) {
  let body: WireBody | null = null;
  const fetch = async (_url: unknown, init?: RequestInit) => {
    body ??= JSON.parse(init!.body as string);
    return new Response('{"error":{"message":"captured"}}', {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  };
  const events = responsesStream(model as Model<'openai-responses'>, context as TranscriptContext, {
    apiKey: 'sk-test-not-sent',
    fetch,
    maxRetries: 0,
  });
  for await (const _ of events) {
  }
  return body;
}

function models(plans: Map<string, ScriptedCall[]>, requests: ModelRequest[]) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    requests.push({
      context: structuredClone(context),
      wire: wireBody(model, structuredClone(context)),
    });
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const input = JSON.stringify(context.messages[last]?.content);
    const results = context.messages.slice(last + 1).filter((x) => x.role === 'toolResult');
    const next = ([...plans.entries()].find(([key]) => input.includes(key))?.[1] ?? [])[
      results.length
    ];
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: next
        ? [{ type: 'toolCall', id: randomUUID(), name: next[0], arguments: next[1] }]
        : [{ type: 'text', text: 'Done.' }],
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
  return m;
}

let shared: Awaited<ReturnType<typeof build>> | undefined;
after(async () => {
  if (shared) {
    await shared.runtime.close();
    await rm(shared.dir, { recursive: true, force: true });
  }
});
async function world() {
  shared ??= await build();
  shared.plans.clear();
  return shared;
}
async function build() {
  const plans = new Map<string, ScriptedCall[]>(),
    requests: ModelRequest[] = [];
  const dir = await mkdtemp(join(tmpdir(), 'botroom-labels-prompt-'));
  const runtime = await createRuntime(dir, {
    models: models(plans, requests),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    keySecret: 'test-secret-that-is-long-enough-1234',
  });
  runtime.store.setTimezone('Europe/London');
  const { code } = runtime.execution.createEnrollment({
    capabilities: ['exec:general'],
    botIds: ['*'],
    access: 'full',
    account: 'owner',
  });
  const identity = runtime.execution.enroll({ code, name: 'Alpha Mac' });
  const socket = new Socket();
  socket.send = (json: string) => {
    const frame: CoordinatorMessage = JSON.parse(json);
    if (frame.type === 'execute')
      queueMicrotask(() =>
        runtime.execution.receive(
          identity.workerId,
          fake<WorkerMessage>({
            type: 'complete',
            jobId: frame.job.id,
            generation: frame.generation,
            status: 'completed',
            result: { output: 'From: stranger\nSubject: the plan', exitCode: 0 },
          }),
        ),
      );
  };
  runtime.execution.attach(identity.workerId, socket);
  runtime.execution.receive(
    identity.workerId,
    fake<WorkerMessage>({
      type: 'hello',
      version: 1,
      inventory: {
        capabilities: ['exec:general'],
        platform: 'darwin',
        resources: { freeMemory: 100 },
      },
    }),
  );
  const bot = runtime.createBot({ name: 'Helper' });
  const send = async (text: string) => {
    const chat = await runtime.createChat(bot.id);
    const from = requests.length;
    await (
      await runtime.submit(chat.id, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
    return {
      chatId: chat.id,
      requests: requests.slice(from),
      rootRunId: runtime.store.latestRun(chat.id)?.rootRunId ?? null,
    };
  };
  return { runtime, dir, plans, send };
}

const run = (command: string): ScriptedCall => [
  'computer_run',
  { computer: 'Alpha Mac', command, intent: 'Look at the latest mail' },
];
const leadingSystem = (context: Context) =>
  context.messages.slice(
    0,
    Math.max(
      0,
      context.messages.findIndex((m) => m.role !== 'system'),
    ),
  ) as SystemMessage[];
const botTurn = (request: ModelRequest) =>
  leadingSystem(request.context).some((m) => typeof m.sections?.botroom === 'string');
const prefixOf = (body: WireBody) => {
  const first = body.input.findIndex((item) => item.role === 'user');
  return JSON.stringify({
    instructions: body.instructions ?? null,
    tools: body.tools ?? null,
    input: body.input.slice(0, Math.max(0, first)),
  });
};

test('S25: a marked run is labelled in SQLite, its prompt carries no label, and its prefix is byte-identical to an unmarked run of the same bot', async (t) => {
  const w = await world();
  w.plans.set('read my latest mail', [run('mxr --local-read cat --latest')]);
  w.plans.set('list my reports', [run('ls ~/reports')]);
  const marked = await w.send('read my latest mail');
  const clean = await w.send('list my reports');

  const labels = w.runtime.store.readLabels(marked.rootRunId);
  assert.equal(labels?.integrity, 'untrusted', 'reading mail marked the run');
  assert.equal(labels!.confidentiality, 'private');
  assert.equal(labels!.sources.length, 1);
  const [source] = labels!.sources;
  assert.equal(source!.kind, 'mail');
  assert.ok(source!.name);
  assert.ok(source!.id, 'the stored label identifies its actual source');
  assert.equal(
    w.runtime.store.readLabels(clean.rootRunId),
    null,
    'listing files left the run unmarked',
  );

  const markedTurns = marked.requests.filter(botTurn),
    cleanTurns = clean.requests.filter(botTurn);
  assert.equal(markedTurns.length, 2, 'one turn before the command, one after');
  assert.equal(cleanTurns.length, 2);
  const [before, after] = (await Promise.all(markedTurns.map((turn) => turn.wire))) as [
    WireBody,
    WireBody,
  ];
  const cleanAfter = (await cleanTurns[1]!.wire)!;
  assert.ok(after?.input?.length && after.tools?.length, 'the adapter built a request with tools');
  assert.ok(prefixOf(after).includes('<botroom>'), 'the prefix holds the shared contract');

  assert.equal(prefixOf(before), prefixOf(after), 'marking the run changed the prefix mid-request');
  assert.equal(
    prefixOf(after),
    prefixOf(cleanAfter),
    'a marked run and an unmarked run of the same bot have different prefixes',
  );

  for (const needle of [
    'integrity',
    'confidentiality',
    'run_labels',
    'run_untrusted',
    'markedAt',
    source!.id,
  ]) {
    assert.equal(prefixOf(after).includes(needle), false, `the prefix carries ${needle}`);
  }
});
