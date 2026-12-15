import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { fake } from './fake.ts';
import type { TestContext } from 'node:test';
import type {
  AssistantMessage,
  JsonObject,
  TextContent,
  ToolResultMessage,
  Usage,
} from '@earendil-works/pi-ai';

import type { Runtime } from '../../server/runtime/compose.ts';
import type { RunRow } from '../../server/store/index.ts';
import type { HelperRunRow } from '../../server/work/index.ts';

export type ModelCall = {
  helper: boolean;
  model: string;
  input: string;
  step: number;
  results: { tool: string; text: string }[];
  at: number;
};
export type Step = {
  tool?: [name: string, args: JsonObject];
  text?: string;
  hang?: boolean;
  wait?: Promise<unknown>;
  then?: Step;
};
type Plan = (call: ModelCall) => Step | undefined;
export type Script = { parent: Plan; helper: Plan };

export { ctx };
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const deferred = () => {
  let resolve!: (value?: unknown) => void;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
export async function until(check: () => unknown, ms = 10_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) return false;
    await sleep(20);
  }
  return true;
}

export const REPORT = {
  status: 'completed',
  summary: 'The levy rebate needs form C1.',
  findings: [{ text: 'Form C1 is listed.', citation: 'https://example.com/levy' }],
  limitations: [],
};
export const reports =
  (gate?: Promise<unknown>) =>
  (call: ModelCall): Step =>
    call.step === 0
      ? gate
        ? { wait: gate, then: { tool: ['helper_report', REPORT] } }
        : { tool: ['helper_report', REPORT] }
      : { text: 'Reported.' };
export const hangs = (): Step => ({ hang: true });

function scriptedModels(script: Script, log: ModelCall[]) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context, options = {}) => {
    const base = {
      role: 'assistant' as const,
      api: model.api,
      provider: model.provider,
      model: model.id,
      timestamp: Date.now(),
    };
    const usage: Usage = {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    const stream = createAssistantMessageEventStream();
    const messages = context.messages ?? [];
    const last = messages.findLastIndex((x) => x.role === 'user');
    const raw = messages[last]?.content;
    const input =
      typeof raw === 'string'
        ? raw
        : (raw || [])
            .filter((c): c is TextContent => c.type === 'text')
            .map((c) => c.text)
            .join('\n');
    const helper = messages.some(
      (x) => x.role === 'user' && /You are a helper doing a job/.test(JSON.stringify(x.content)),
    );
    const results = messages
      .slice(last + 1)
      .filter((x): x is ToolResultMessage => x.role === 'toolResult')
      .map((x) => ({
        tool: x.toolName,
        text: (x.content || []).map((c) => (c as { text?: string }).text).join(''),
      }));
    const call: ModelCall = {
      helper,
      model: model.id,
      input,
      step: results.length,
      results,
      at: Date.now(),
    };
    log.push(call);
    const plan = (helper ? script.helper(call) : script.parent(call)) ?? { text: 'Done.' };
    const aborted = () => {
      const message: AssistantMessage = { ...base, content: [], stopReason: 'aborted', usage };
      stream.push({ type: 'error', reason: 'aborted', error: message });
      stream.end(message);
    };
    const emit = (step: Step) => {
      if (options.signal?.aborted) return aborted();
      if (step.hang) {
        options.signal?.addEventListener('abort', aborted, { once: true });
        return;
      }
      const content: AssistantMessage['content'] = step.tool
        ? [{ type: 'toolCall', id: randomUUID(), name: step.tool[0], arguments: step.tool[1] }]
        : [{ type: 'text', text: step.text! }];
      const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
        ...base,
        usage,
        content,
        stopReason: step.tool ? 'toolUse' : 'stop',
      };
      stream.push({ type: 'start', partial: { ...message, content: [] } });
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    };
    if (plan.wait) {
      let done = false;
      options.signal?.addEventListener(
        'abort',
        () => {
          if (!done) {
            done = true;
            aborted();
          }
        },
        { once: true },
      );
      void plan.wait.then(() => {
        if (!done) {
          done = true;
          emit(plan.then!);
        }
      });
    } else queueMicrotask(() => emit(plan));
    return stream;
  };
  return m;
}

export const SCRIPTED_MODELS = [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }];
export async function open(
  dir: string,
  script: Script,
  log: ModelCall[],
  modelChoices = SCRIPTED_MODELS,
  options: { keySecret?: string } = {},
) {
  const runtime = await createRuntime(dir, {
    models: scriptedModels(script, log),
    modelChoices,
    ...options,
  });
  try {
  } catch {}
  return runtime;
}

export function shortenNextRoot(
  runtime: Runtime,
  matches: (chatId: string) => boolean,
  ms: number,
) {
  const store = runtime.store,
    original = store.beginRun.bind(store);
  let used = false;
  store.beginRun = (id, requestId, parentRun, ...rest) => {
    const run = original(id, requestId, parentRun, ...rest);
    if (used || parentRun || !matches(id)) return run;
    used = true;
    store.db.prepare('UPDATE runs SET deadline=? WHERE id=?').run(Date.now() + ms, run.id);
    return store.db.prepare('SELECT * FROM runs WHERE id=?').get(run.id) as RunRow;
  };
}

export const runsOf = (runtime: Runtime, chatId: string) =>
  runtime.store.db
    .prepare('SELECT * FROM runs WHERE chatId=? ORDER BY created,rowid')
    .all(chatId) as RunRow[];
export const helperRow = (runtime: Runtime, childChatId: string) =>
  (runtime.store.db.prepare('SELECT * FROM helper_runs WHERE childChatId=?').get(childChatId) as
    | HelperRunRow
    | undefined) ?? null;
export const helperChats = (runtime: Runtime) =>
  (
    runtime.store.db
      .prepare("SELECT chatId FROM threads WHERE kind='helper' ORDER BY rowid")
      .all() as { chatId: string }[]
  ).map((row) => row.chatId);
export const wakes = (runtime: Runtime, deskId: string) =>
  runsOf(runtime, deskId).filter((run) => run.requestId.startsWith('helper-result-'));
export const toolResults = async (runtime: Runtime, chatId: string, name: string) =>
  ((await runtime.monitor(chatId)).entries ?? [])
    .flatMap((e) => e.model || [])
    .filter((m): m is ToolResultMessage => m.role === 'toolResult' && m.toolName === name)
    .map((m) => (m.content || []).map((c) => (c as { text?: string }).text).join(''));

type Chat = Awaited<ReturnType<Runtime['createChat']>>;
export type Fixture = {
  dir: string;
  log: ModelCall[];
  script: Script;
  runtime: Runtime;
  bot: ReturnType<Runtime['createBot']>;
  desk: Chat;
  send: (text: string, chatId?: string) => Promise<unknown>;
  restart: () => Promise<void>;
};

export async function fixture(
  t: TestContext,
  dir: string | null = null,
  modelChoices = SCRIPTED_MODELS,
  options: { keySecret?: string } = {},
) {
  dir ??= await mkdtemp(join(tmpdir(), 'helper-bg-'));
  const log: ModelCall[] = [],
    script: Script = { parent: () => undefined, helper: () => undefined };
  const f = {
    dir,
    log,
    script,
    runtime: await open(dir, script, log, modelChoices, options),
  } as Fixture;
  f.bot = f.runtime.createBot({ name: 'Lead', instructions: 'Test bot.' }, 'owner');
  f.desk = await f.runtime.createChat(f.bot.id, 'Desk');
  f.runtime.store.setThread(f.desk.id, f.bot.id, 'desk', 'account:owner');
  f.send = async (text, chatId = f.desk.id) =>
    (
      await f.runtime.submit(chatId, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    )
      .wait(ctx)
      .then(
        (r) => r,
        (e) => ({ status: 'rejected', reason: e.message }),
      );
  f.restart = async () => {
    await f.runtime.close();
    f.runtime = await open(dir!, script, log, modelChoices, options);
  };
  t.after(async () => {
    try {
      await f.runtime.close();
    } catch {}
    await rm(dir!, { recursive: true, force: true });
  });
  return f;
}

export const asksHelper =
  (task: string, extra = {}) =>
  (call: ModelCall): Step =>
    call.step === 0 && !isContinuation(call)
      ? { tool: ['helper_run', { task, model: { provider: 'openai', id: 'gpt-4.1' }, ...extra }] }
      : { text: 'Asked a helper.' };
export const isContinuation = (call: ModelCall) =>
  /Botroom helper result|Botroom slice \d/.test(call.input);

async function crashOutput(dir: string, scenario: string) {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), scenario, dir], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let out = '';
  child.stdout.on('data', (chunk) => {
    out += chunk;
  });
  const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
    (resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({ code, signal }));
    },
  );
  return { exit, output: out.trim().split('\n').at(-1)! };
}

export async function crashWithHangingHelper(dir: string) {
  const { exit, output } = await crashOutput(dir, 'crash-child');
  return { exit, ...(JSON.parse(output) as { desk: string; helper: string; deskRuns: number }) };
}

export async function crashWithHangingTeammate(dir: string) {
  const { exit, output } = await crashOutput(dir, 'delegate-crash-child');
  return {
    exit,
    ...(JSON.parse(output) as {
      desk: string;
      child: string;
      requestId: string;
      childRunId: string;
      rootRunId: string;
    }),
  };
}

async function crashChild(dir: string) {
  for (const name of ['log', 'warn', 'error'] as const) console[name] = () => {};
  const log: ModelCall[] = [],
    script: Script = { helper: hangs, parent: asksHelper('Background read') };
  const runtime = await open(dir, script, log);
  const bot = runtime.createBot({ name: 'Lead', instructions: 'Test bot.' }, 'owner');
  const desk = await runtime.createChat(bot.id, 'Desk');
  runtime.store.setThread(desk.id, bot.id, 'desk', 'account:owner');
  await (
    await runtime.submit(desk.id, 'read it in the background', randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    })
  ).wait(ctx);
  await until(
    () => helperChats(runtime).length === 1 && !!runtime.store.run(helperChats(runtime)[0]!),
  );
  await sleep(200);
  const [helper] = helperChats(runtime);
  process.stdout.write(
    `${JSON.stringify({ desk: desk.id, helper, deskRuns: runsOf(runtime, desk.id).length })}\n`,
    () => process.kill(process.pid, 'SIGKILL'),
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === 'crash-child')
  await crashChild(process.argv[3]!);

async function crashDelegatedChild(dir: string) {
  for (const name of ['log', 'warn', 'error'] as const) console[name] = () => {};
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
            : { hang: true }
          : call.step === 0
            ? {
                tool: [
                  'message_bot',
                  { bot: 'Crash PA', message: 'SIGKILL delegate work', mode: 'background' },
                ],
              }
            : { text: 'PA is working.' },
    };
  const runtime = await open(dir, script, log);
  const lead = runtime.createBot({ name: 'Lead', instructions: 'Test bot.' }, 'owner');
  runtime.createBot({ name: 'Crash PA', instructions: 'Test teammate.' }, 'owner');
  const desk = await runtime.createChat(lead.id, 'Desk');
  runtime.store.setThread(desk.id, lead.id, 'desk', 'account:owner');
  await (
    await runtime.submit(desk.id, 'Begin the delegated crash check', randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    })
  ).wait(ctx);
  const ready = await until(
    () =>
      runtime.store.db
        .prepare("SELECT 1 FROM work_items WHERE title='SIGKILL delegated effect'")
        .get() && log.some((call) => /SIGKILL delegate work/.test(call.input) && call.step === 1),
  );
  if (!ready) {
    await runtime.close();
    throw new Error('The teammate did not reach its post-effect crash boundary.');
  }
  const task = runtime.store.db
    .prepare("SELECT childChatId,requestId,rootRunId FROM delegated_runs WHERE mode='background'")
    .get();
  if (!task || typeof task.childChatId !== 'string') {
    await runtime.close();
    throw new Error('The crash task is missing.');
  }
  const run = runtime.store.latestRun(task.childChatId);
  if (!run) {
    await runtime.close();
    throw new Error('The crash task has no child run.');
  }
  process.stdout.write(
    `${JSON.stringify({ desk: desk.id, child: task.childChatId, requestId: task.requestId, childRunId: run.id, rootRunId: task.rootRunId })}\n`,
    () => process.kill(process.pid, 'SIGKILL'),
  );
}

if (
  process.argv[1] === fileURLToPath(import.meta.url) &&
  process.argv[2] === 'delegate-crash-child'
)
  await crashDelegatedChild(process.argv[3]!);
