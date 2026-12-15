import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createRuntime } from '../server/runtime/index.ts';
import { createHttpServer } from '../server/entry/index.ts';
import type { JobResult } from '../server/execution/index.ts';
import { WorkerAgent } from '../workers/agent.mjs';
import type { AddressInfo } from 'node:net';

type Evidence = {
  engine: string | undefined;
  directory: string;
  started: string;
  passed: boolean;
  reviews: unknown[];
  failureJob?: unknown;
  failureEvents?: unknown;
  independentBCompletedBeforeApproval?: boolean;
  error?: string;
  finished?: string;
};
type Message = { role: string; content?: { type: string; text: string }[] };

if (process.env.BOTROOM_NATIVE_LIVE !== '1')
  throw new Error(
    'Opt in with BOTROOM_NATIVE_LIVE=1. Uses bot/installed-agent subscriptions and retains native diagnostic histories. Only disposable temporary files may be approved.',
  );
const engine = process.env.BOTROOM_APPROVAL_ENGINE;
if (!(['codex', 'claude'] as (string | undefined)[]).includes(engine))
  throw new Error('Choose BOTROOM_APPROVAL_ENGINE=codex or claude.');
const binary = process.env[engine === 'codex' ? 'BOTROOM_CODEX_BINARY' : 'BOTROOM_CLAUDE_BINARY'];
if (!binary) throw new Error('Supply the installed engine absolute binary path.');
const directory = await mkdtemp(join(tmpdir(), `botroom-real-approval-${engine}-`));
const workspace = join(directory, 'scratch');
await mkdir(workspace);
const marker = `BOTROOM_APPROVAL_${randomUUID()}`;
const path = join(workspace, 'approved.txt');
const program = `from pathlib import Path; Path(${JSON.stringify(path)}).write_text(${JSON.stringify(marker)})`;
const command = `python3 -c '${program}'`;
let runtime!: Awaited<ReturnType<typeof createRuntime>>,
  server!: ReturnType<typeof createHttpServer>,
  worker!: WorkerAgent;
const evidence: Evidence = {
  engine,
  directory,
  started: new Date().toISOString(),
  passed: false,
  reviews: [],
};
async function file() {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}
async function until(check: () => unknown, milliseconds = 180000) {
  const end = Date.now() + milliseconds;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(
    'Real approval acceptance timed out. Inspect the retained scoped directory and evidence.',
  );
}
try {
  runtime = await createRuntime(join(directory, 'coordinator'));
  const bot = runtime.createBot({
    name: `Approval acceptance ${engine}`,
    instructions:
      'Follow the explicit acceptance request. Native agents are tools, not your reasoning engine. When native task A awaits approval, finish independent task B with remember and end the turn. Never poll or route around a waiting or denied task. The automatic task-result notification will arrive later. Do not create other bots or use unrelated tools.',
  });
  const chat = await runtime.createChat(bot.id);
  server = createHttpServer(runtime, { token: 'disposable-approval-owner' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const capabilities = [
    'workspace:scratch',
    `engine:${engine}`,
    `auth:${engine}`,
    'approval:native',
  ];
  const { code } = runtime.execution.createEnrollment({ capabilities, botIds: [bot.id] });
  worker = new WorkerAgent({
    coordinatorUrl: url,
    name: `Real installed ${engine}`,
    stateDir: join(directory, 'worker'),
    workspaces: { scratch: workspace },
    engines: { [engine!]: { binary } },
    approvals: true,
  });
  await worker.start({ enroll: code });
  const prompt =
    engine === 'codex'
      ? `Use the command-execution tool to run exactly this one command: ${command}\nDo not use apply_patch, edit files another way, verify with another command, or change permissions. This is a disposable local acceptance file. Wait for exact owner permission when requested, then report ${marker}.`
      : `Use only the Write tool to create ${path} with exact contents ${marker}. Do not run shell commands, use another tool to write, inspect unrelated files, or change permissions. Wait for exact owner permission when requested, then report ${marker}.`;
  await runtime.submit(
    chat.id,
    `Two independent authorized tasks. A: call native_agent ONCE with engine ${engine}, workspaceId scratch, and this exact prompt:\n${prompt}\nB: while A awaits approval, call remember with a note titled "approval-independent-B" and the body "B completed before approval". B does not depend on A. Do B before ending your initial reply. Do not poll job_status. The owner will decide the exact action separately; you cannot approve it.`,
    randomUUID(),
  );
  console.log(
    JSON.stringify({ phase: 'started', url, chatId: chat.id, directory, pid: process.pid }),
  );
  await until(() => {
    const failed = runtime.execution
      .jobs(chat.id)
      .find((j) => ['failed', 'cancelled', 'needs_review'].includes(j.status));
    if (failed) {
      evidence.failureJob = failed;
      evidence.failureEvents = runtime.execution.events(failed.id);
      throw new Error(
        `Native task ended before approval: ${failed.status} ${JSON.stringify(failed.result)}`,
      );
    }
    return (
      runtime.execution.approvals(chat.id).some((a) => a.status === 'pending') &&
      runtime.knowledge.search(bot.id).some((note) => note.title === 'approval-independent-B')
    );
  });
  assert.equal(await file(), null, 'No file effect may happen before owner approval.');
  const approval = runtime.execution.approvals(chat.id).find((a) => a.status === 'pending')!;
  const details = approval.payload.details;
  evidence.reviews.push(approval.payload);
  console.log(JSON.stringify({ phase: 'review', payload: approval.payload }));
  if (engine === 'codex')
    assert.ok(
      [command, `/bin/zsh -lc ${JSON.stringify(command)}`].includes(details.command as string),
      'Only the exact disposable command, optionally wrapped by the installed local shell, can be approved by this fixture.',
    );
  else {
    assert.equal(details.toolName, 'Write');
    assert.equal((details.input as { file_path?: unknown }).file_path, path);
    assert.equal((details.input as { content?: unknown }).content, marker);
  }
  evidence.independentBCompletedBeforeApproval = true;
  const decided = await fetch(
    `${url}/api/v1/approvals/${encodeURIComponent(approval.id)}/decision`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer disposable-approval-owner',
      },
      body: JSON.stringify({
        operationId: randomUUID(),
        fingerprint: approval.fingerprint,
        decision: 'allow',
      }),
    },
  );
  assert.equal(decided.status, 200, await decided.text());
  await until(() =>
    runtime.execution
      .jobs(chat.id)
      .some(
        (j) => j.status === 'completed' && (j.result as JobResult | null)?.output.includes(marker),
      ),
  );
  await until(async () => {
    const snapshot = await runtime.snapshot(chat.id);
    return (
      !snapshot.chats.find((c) => c.id === chat.id)!.busy &&
      snapshot.view!.entries.some((entry) =>
        (entry.model as Message[] | null | undefined)?.some(
          (m) =>
            m.role === 'assistant' &&
            m.content?.some((p) => p.type === 'text' && p.text.includes(marker)),
        ),
      )
    );
  });
  assert.equal(await file(), marker);
  const jobs = runtime.execution.jobs(chat.id);
  assert.equal(jobs.length, 1);
  assert.equal(runtime.store.bot(bot.id).model, bot.model);
  const runs = runtime.store.db
    .prepare('SELECT rootRunId,requestId FROM runs WHERE chatId=?')
    .all(chat.id) as { rootRunId: string; requestId: string }[];
  assert.equal(new Set(runs.map((run) => run.rootRunId)).size, 1);
  assert.ok(runs.some((run) => run.requestId === `native-result-${jobs[0]!.id}`));
  Object.assign(evidence, {
    passed: true,
    reasoningProvider: bot.provider,
    reasoningModel: bot.model,
    sessionId: (jobs[0]!.result as JobResult).sessionId,
    jobId: jobs[0]!.id,
    verified: [
      'real subscription reasoning',
      'installed native subscription tool',
      'paired WebSocket placement',
      'no effect before approval',
      'independent B before grant',
      'exact owner HTTP approval',
      'actual file output',
      'automatic result continuation',
      'same root tool budget',
      'one native dispatch',
    ],
  });
} catch (error) {
  evidence.error = (error as Error).message;
  throw error;
} finally {
  evidence.finished = new Date().toISOString();
  await mkdir('evidence/approvals', { recursive: true });
  await writeFile(
    `evidence/approvals/live-${engine}-${evidence.started.replace(/[:.]/g, '-')}.json`,
    JSON.stringify(evidence, null, 2),
  );
  await writeFile(`evidence/approval-live-${engine}.json`, JSON.stringify(evidence, null, 2));
  if (worker) await worker.close();
  if (runtime) await runtime.close();
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  console.log(JSON.stringify(evidence, null, 2));
}
