import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createRuntime } from '../server/runtime/index.ts';
import { createHttpServer } from '../server/entry/index.ts';
import type { Job } from '../server/execution/index.ts';
import { WorkerAgent } from '../workers/agent.mjs';
import type { AddressInfo } from 'node:net';

type AgentResult = { output: string; sessionId?: string };
type Message = {
  role: string;
  toolName?: string;
  isError?: boolean;
  content?: { type: string; text: string }[];
};

if (process.env.BOTROOM_NATIVE_LIVE !== '1')
  throw new Error(
    'Opt in with BOTROOM_NATIVE_LIVE=1. Uses bot reasoning and installed-agent subscription turns. Leaves native diagnostic histories.',
  );
const engines: { codex?: { binary: string }; claude?: { binary: string } } = {};
if (process.env.BOTROOM_CODEX_BINARY) engines.codex = { binary: process.env.BOTROOM_CODEX_BINARY };
if (process.env.BOTROOM_CLAUDE_BINARY)
  engines.claude = { binary: process.env.BOTROOM_CLAUDE_BINARY };
if (!Object.keys(engines).length)
  throw new Error('Set absolute BOTROOM_CODEX_BINARY and/or BOTROOM_CLAUDE_BINARY.');
const directory = await mkdtemp(join(tmpdir(), 'botroom-bot-agents-'));
const workspace = join(directory, 'scratch');
await mkdir(workspace);
let runtime: Awaited<ReturnType<typeof createRuntime>> | undefined,
  server: ReturnType<typeof createHttpServer> | undefined,
  worker: WorkerAgent | undefined;
const outcomes: Record<string, unknown>[] = [];
try {
  runtime = await createRuntime(join(directory, 'coordinator'));
  assert.ok(runtime.models.length, 'Sign in with ChatGPT for the bot reasoning model first.');
  const bot = runtime.createBot({
    name: 'Agent tool acceptance',
    instructions:
      'Follow explicit tool requests. Use computer_inventory to find the scratch workspace, native_agent to invoke the requested engine, and job_status until it finishes. Never simulate results. Do not edit files or invoke other tools.',
  });
  server = createHttpServer(runtime, { token: 'disposable-local-owner' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const capabilities = [
    'workspace:scratch',
    ...Object.keys(engines).flatMap((engine) => [`engine:${engine}`, `auth:${engine}`]),
  ];
  const { code } = runtime.execution.createEnrollment({ capabilities, botIds: [bot.id] });
  worker = new WorkerAgent({
    coordinatorUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    name: 'Installed agent tools',
    stateDir: join(directory, 'worker'),
    workspaces: { scratch: workspace },
    commands: {},
    engines,
  });
  await worker.start({ enroll: code });
  for (const engine of Object.keys(engines)) {
    const chat = await runtime.createChat(bot.id);
    const marker = `BOTROOM_TOOL_${randomUUID()}`;
    const timer = setTimeout(() => {
      void runtime!.stop(chat.id);
    }, 150000);
    try {
      const submitted = await runtime.submit(
        chat.id,
        `Use native_agent with engine "${engine}", workspaceId "scratch", and prompt "Reply exactly ${marker}. Do not call tools or change files." Wait for the actual completed job and return its exact output.`,
        randomUUID(),
      );
      const settled = await submitted.wait(BACKGROUND_CONTEXT);
      assert.equal(settled.status, 'done');
      const jobs: Job[] = runtime.execution
        .jobs(chat.id)
        .filter((j) => j.input.kind === 'agent' && j.input.engine === engine);
      assert.equal(
        jobs.length,
        1,
        'The bot must submit one real native-agent operation, not simulate it or submit duplicates.',
      );
      const job = jobs[0] as Job & { result: AgentResult };
      assert.equal(
        job.status,
        'completed',
        JSON.stringify({ status: job.status, reason: job.reason, result: job.result }),
      );
      assert.equal(job.workerId, worker.credentials!.workerId);
      assert.ok(job.result.output.includes(marker));
      assert.ok(
        runtime.execution.events(job.id).some((e: { kind: string }) => e.kind === 'text_delta'),
        'Native progress must reach the coordinator.',
      );
      const view = await runtime.monitor(chat.id);
      const messages: Message[] = view.entries.flatMap((e) => (e.model || []) as Message[]);
      assert.ok(
        messages.some(
          (m) => m.role === 'toolResult' && m.toolName === 'native_agent' && !m.isError,
        ),
      );
      assert.ok(
        messages.some(
          (m) =>
            m.role === 'assistant' &&
            m.content?.some((c) => c.type === 'text' && c.text.includes(marker)),
        ),
        'The bot must receive and report the installed agent result.',
      );
      assert.equal(runtime.store.bot(bot.id).provider, bot.provider);
      outcomes.push({
        engine,
        reasoningProvider: bot.provider,
        reasoningModel: bot.model,
        passed: true,
        sessionId: job.result.sessionId,
        verified: [
          'subscription bot reasoning',
          'native_agent tool invocation',
          'eligible paired worker placement',
          'real installed CLI subscription reply',
          'progress through WebSocket',
          'result back to bot chat',
        ],
      });
    } finally {
      clearTimeout(timer);
    }
  }
  console.log(JSON.stringify(outcomes, null, 2));
} finally {
  if (worker) await worker.close();
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server!.close(resolve));
  }
  if (runtime) await runtime.close();
  await rm(directory, { recursive: true, force: true });
}
