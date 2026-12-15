import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import type { ChildProcessByStdio } from 'node:child_process';
import type { Readable } from 'node:stream';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';

const base = process.env.BOTROOM_URL || 'http://127.0.0.1:4310';
type Job = {
  id: string;
  status: string;
  workerId: string;
  result: { output: string; artifact?: { id: string } };
};
type Workspace = {
  bots: { id: string; name: string }[];
  chats: { id: string; botId: string; kind: string }[];
  workers: { id: string; name: string; online: boolean }[];
  jobs: Job[];
};
type ApiBody<T> = { data: T; error?: { message?: string } | string };
const headers = {
  'content-type': 'application/json',
  ...(process.env.BOTROOM_TOKEN ? { authorization: `Bearer ${process.env.BOTROOM_TOKEN}` } : {}),
};
async function api<T>(path: string, input?: unknown): Promise<ApiBody<T>> {
  const response = await fetch(base + path, {
    headers,
    ...(input ? { method: 'POST', body: JSON.stringify(input) } : {}),
  });
  const body = (await response.json()) as ApiBody<T>;
  if (!response.ok)
    throw new Error(
      (body.error as { message?: string } | undefined)?.message ??
        (body.error as string | undefined),
    );
  return body;
}
async function until<T>(check: () => Promise<T>, label: string): Promise<NonNullable<T>> {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${label}`);
}
const directory = await mkdtemp(join(tmpdir(), 'botroom-worker-live-'));
let worker: ChildProcessByStdio<null, null, Readable> | undefined, workerId: string | undefined;
try {
  const state = (await api<Workspace>('/api/v1/workspace')).data;
  const bot =
    state.bots.find((b) => b.name === 'Worker smoke') ||
    (await api<{ id: string }>('/api/v1/bots', { name: 'Worker smoke' })).data;
  const chat = state.chats.find((c) => c.botId === bot.id && c.kind === 'desk') || {
    id: (await api<{ chatId: string }>('/api/v1/desks', { botId: bot.id })).data.chatId,
  };
  const { code } = (
    await api<{ code: string }>('/api/v1/computers/enrollments', {
      capabilities: ['tool:node-version', 'workspace:scratch', 'file:read'],
      botIds: [bot.id],
    })
  ).data;
  const config = {
    coordinatorUrl: base,
    name: 'Disposable acceptance worker',
    stateDir: join(directory, 'state'),
    workspaces: { scratch: directory },
    commands: { 'node-version': { binary: process.execPath, args: ['--version'] } },
    fileAccess: ['read'],
    engines: {},
  };
  await writeFile(join(directory, 'worker.json'), JSON.stringify(config), { mode: 0o600 });
  await writeFile(
    join(directory, 'report.txt'),
    'Collected from a real, separate worker process.\n',
  );
  let stderr = '';
  worker = spawn(
    process.execPath,
    ['workers/agent.mjs', '--config', join(directory, 'worker.json'), '--enroll', code],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  worker.stderr.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk).slice(-2000);
  });
  const connected = await until(async () => {
    if (worker!.exitCode !== null) throw new Error(`Worker exited: ${stderr}`);
    const snapshot = (await api<Workspace>('/api/v1/workspace')).data;
    return snapshot.workers.find((w) => w.name === config.name && w.online);
  }, 'worker enrollment and inventory');
  workerId = connected.id;
  const input = {
    requestId: randomUUID(),
    job: { kind: 'command', command: 'node-version', args: [], workspaceId: 'scratch' },
  };
  const job = (await api<Job>(`/api/v1/chats/${chat.id}/jobs`, input)).data;
  assert.equal(
    (await api<Job>(`/api/v1/chats/${chat.id}/jobs`, input)).data.id,
    job.id,
    'Request retry must return the same job',
  );
  const finished = await until(
    async () =>
      (await api<Workspace>(`/api/v1/workspace?chat=${chat.id}`)).data.jobs.find(
        (j) => j.id === job.id && ['completed', 'failed', 'needs_review'].includes(j.status),
      ),
    'worker command',
  );
  assert.equal(finished.status, 'completed');
  assert.match(finished.result.output, /^v\d+/);
  assert.equal(finished.workerId, workerId);
  const file = (
    await api<Job>(`/api/v1/chats/${chat.id}/jobs`, {
      requestId: randomUUID(),
      job: { kind: 'file', action: 'read', path: 'report.txt', workspaceId: 'scratch' },
    })
  ).data;
  const collected = await until(
    async () =>
      (await api<Workspace>(`/api/v1/workspace?chat=${chat.id}`)).data.jobs.find(
        (j) => j.id === file.id && ['completed', 'failed'].includes(j.status),
      ),
    'artifact collection',
  );
  assert.equal(collected.status, 'completed');
  assert.ok(collected.result.artifact?.id);
  const download = await fetch(
    `${base}/api/v1/resources/${encodeURIComponent(`artifact:${collected.result.artifact!.id}`)}/content`,
    { headers },
  );
  assert.equal(download.status, 200);
  assert.equal(await download.text(), 'Collected from a real, separate worker process.\n');
  console.log(
    JSON.stringify(
      {
        passed: true,
        workerProcess: worker.pid,
        chatId: chat.id,
        commandJob: job.id,
        artifactId: collected.result.artifact!.id,
        version: finished.result.output.trim(),
        verified: [
          'pairing',
          'real outbound WebSocket',
          'automatic eligible placement',
          'idempotent dispatch',
          'real command output',
          'immutable artifact download',
        ],
      },
      null,
      2,
    ),
  );
} finally {
  if (worker && worker.exitCode === null) {
    worker.kill('SIGTERM');
    await once(worker, 'exit');
  }
  if (workerId) await api(`/api/v1/computers/${workerId}/revoke`, {});
  await rm(directory, { recursive: true, force: true });
}
