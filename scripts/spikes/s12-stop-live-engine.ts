import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/index.ts';
import { WorkerAgent } from '../../workers/agent.mjs';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { WorkerMessage, WorkerSocket } from '../../server/execution/index.ts';

type Mark = { ms: number; hop: string } & Record<string, unknown>;
type Report = {
  engine: string;
  binary: string;
  capabilities: string[];
  runBeforeStop?: string | null;
  enginesAliveAfter?: number[];
  runAfterStop?: string | null;
  jobEvents?: string[];
  job?: { status: string; reason: unknown };
  error?: string;
  trace?: Mark[];
  verdict?: string;
};

if (process.env.BOTROOM_NATIVE_LIVE !== '1')
  throw new Error('Opt in with BOTROOM_NATIVE_LIVE=1. This spends one native subscription turn.');
const ENGINE =
  process.env.BOTROOM_CLAUDE_BINARY && !process.env.BOTROOM_CODEX_BINARY ? 'claude' : 'codex';
const binary =
  ENGINE === 'codex' ? process.env.BOTROOM_CODEX_BINARY : process.env.BOTROOM_CLAUDE_BINARY;
if (!binary?.startsWith('/'))
  throw new Error('Set an absolute BOTROOM_CODEX_BINARY or BOTROOM_CLAUDE_BINARY.');

const t0 = Date.now();
const trace: Mark[] = [];
const mark = (hop: string, detail = {}) => {
  trace.push({ ms: Date.now() - t0, hop, ...detail });
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const engineName = binary.split('/').at(-1)!;
const enginePids = () => {
  try {
    return execFileSync('pgrep', ['-P', String(process.pid), '-f', engineName], {
      encoding: 'utf8',
    })
      .split('\n')
      .filter(Boolean)
      .map(Number);
  } catch {
    return [];
  }
};
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const PROMPT =
  'Write a 4000-word essay on the history of bridges, in plain prose. Do not call any tools, do not read or write files.';
const models = createModels();
models.setProvider(openaiProvider());
models.streamSimple = (model, context) => {
  const results = context.messages.filter((m) => m.role === 'toolResult').length;
  const message = {
    role: 'assistant',
    api: model.api,
    provider: model.provider,
    model: model.id,
    content: results
      ? [{ type: 'text', text: 'Done.' }]
      : [
          {
            type: 'toolCall',
            id: randomUUID(),
            name: 'native_agent',
            arguments: { engine: ENGINE, workspaceId: 'scratch', prompt: PROMPT },
          },
        ],
    stopReason: results ? 'stop' : 'toolUse',
    timestamp: Date.now(),
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  } satisfies AssistantMessage;
  const stream = createAssistantMessageEventStream();
  queueMicrotask(() => {
    stream.push({ type: 'start', partial: message });
    stream.push({ type: 'done', reason: message.stopReason, message });
    stream.end(message);
  });
  return stream;
};

const dir = await mkdtemp(join(tmpdir(), 'botroom-s12-'));
const scratch = join(dir, 'scratch');
await mkdir(scratch);
const runtime = await createRuntime(join(dir, 'app'), {
  models,
  modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
  keySecret: 'test-secret-that-is-long-enough-1234',
});
runtime.store.setTimezone('Europe/London');

let workerId: string | null = null;
const worker = new WorkerAgent(
  {
    coordinatorUrl: 'http://127.0.0.1:1',
    name: 'Trace Mac',
    stateDir: join(dir, 'worker'),
    workspaces: { scratch },
    commands: {},
    engines: { [ENGINE]: { binary } },
  },
  {
    send: (frame) => {
      if (['complete', 'event', 'started', 'ack', 'progress'].includes(frame.type))
        mark(`worker→coordinator ${frame.type}`, {
          status: (frame as { status?: unknown }).status,
          jobId: (frame as { jobId?: string }).jobId?.slice(0, 8),
        });
      runtime.execution.receive(workerId!, frame as unknown as WorkerMessage);
    },
  },
);
const inventory = await worker.inventory();
const { code } = runtime.execution.createEnrollment({
  capabilities: inventory.capabilities,
  botIds: ['*'],
  access: 'full',
  account: 'owner',
});
workerId = runtime.execution.enroll({ code, name: 'Trace Mac' }).workerId;
class Socket extends EventEmitter {
  declare readyState: number;
  declare send: (json: string) => void;
  constructor() {
    super();
    this.readyState = 1;
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}
const socket = new Socket();
socket.send = (json: string) => {
  const frame = JSON.parse(json);
  if (frame.type !== 'ping')
    mark(`coordinator→worker ${frame.type}`, {
      jobId: (frame.job?.id ?? frame.jobId)?.slice(0, 8),
    });
  void worker.handleMessage(frame);
};
runtime.execution.attach(workerId, socket as WorkerSocket);
runtime.execution.receive(workerId, {
  type: 'hello',
  version: 1,
  inventory,
} as unknown as WorkerMessage);

const report: Report = {
  engine: ENGINE,
  binary,
  capabilities: inventory.capabilities.filter((c) => /engine:|auth:|workspace:/.test(c)),
};
let ok = false;
try {
  const bot = runtime.createBot({ name: 'Tracer' });
  const chat = await runtime.createChat(bot.id);
  const handle = await runtime.submit(chat.id, 'S12 stop trace', randomUUID(), null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
  const waited = handle.wait(ctx).then(
    () => mark('Pi run settled'),
    (error) =>
      mark('Pi run settled with error', { error: String(error?.message ?? error).slice(0, 120) }),
  );
  mark('request submitted');

  let job: ReturnType<typeof runtime.execution.jobs>[number] | null = null,
    pids: number[] = [];
  for (let i = 0; i < 240 && !(job?.status === 'running' && pids.length); i++) {
    await sleep(250);
    job =
      runtime.execution
        .jobs(chat.id, { includeActive: true })
        .find((row) => row.input?.kind === 'agent') ?? null;
    pids = enginePids();
  }
  if (job?.status !== 'running' || !pids.length)
    throw new Error(`The engine never started: job ${job?.status ?? 'none'}, pids ${pids.length}.`);
  mark('engine running', { jobId: job.id.slice(0, 8), pids });
  await sleep(4000);
  report.runBeforeStop = runtime.store.latestRun(chat.id)?.status ?? null;

  mark('Stop called (runtime.stop, the same entry as POST /api/stop and run.stop)');
  await runtime.stop(chat.id);
  mark('Stop returned', { job: runtime.execution.job(job.id)!.status });

  for (
    let i = 0;
    i < 120 &&
    (pids.some(alive) ||
      !['cancelled', 'failed', 'completed', 'needs_review'].includes(
        runtime.execution.job(job.id)!.status,
      ));
    i++
  )
    await sleep(250);
  const settled = runtime.execution.job(job.id)!;
  mark('job settled', { status: settled.status, reason: settled.reason?.slice(0, 120) });
  report.enginesAliveAfter = pids.filter(alive);
  mark('engine processes checked', { alive: report.enginesAliveAfter!.length });
  await Promise.race([waited, sleep(15000)]);
  report.runAfterStop = runtime.store.latestRun(chat.id)?.status ?? null;
  report.jobEvents = runtime.store.db
    .prepare('SELECT kind FROM execution_events WHERE jobId=? ORDER BY id')
    .all(job.id)
    .map((row) => row.kind as string);
  report.job = { status: settled.status, reason: settled.reason };
  ok = settled.status === 'cancelled' && report.enginesAliveAfter!.length === 0;
} catch (error) {
  report.error = String((error as Error)?.stack ?? error).slice(0, 600);
} finally {
  report.trace = trace;
  report.verdict = ok
    ? 'pass: Stop reached the live engine and ended it; the job settled cancelled'
    : 'fail';
  console.log(JSON.stringify(report, null, 2));
  await worker.close().catch(() => {});
  await runtime.close().catch(() => {});
  await rm(dir, { recursive: true, force: true });
  process.exitCode = ok ? 0 : 1;
}
