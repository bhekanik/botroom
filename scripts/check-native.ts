import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { WorkerAgent } from '../workers/agent.mjs';
import type { DispatchedJob, WorkerMessage } from '../workers/agent.mjs';

type Engine = Extract<DispatchedJob, { kind: 'agent' }>['engine'];
type NativeComplete = { status: string; result: { output: string; sessionId?: string } };

if (process.env.BOTROOM_NATIVE_LIVE !== '1')
  throw new Error(
    'Opt in with BOTROOM_NATIVE_LIVE=1. This uses two subscription turns per configured native engine and leaves diagnostic native session history.',
  );
const engines: Partial<Record<Engine, { binary: string }>> = {};
if (process.env.BOTROOM_CODEX_BINARY) engines.codex = { binary: process.env.BOTROOM_CODEX_BINARY };
if (process.env.BOTROOM_CLAUDE_BINARY)
  engines.claude = { binary: process.env.BOTROOM_CLAUDE_BINARY };
if (!Object.keys(engines).length)
  throw new Error('Set absolute BOTROOM_CODEX_BINARY and/or BOTROOM_CLAUDE_BINARY.');
const directory = await mkdtemp(join(tmpdir(), 'botroom-native-acceptance-'));
const frames: WorkerMessage[] = [];
const worker = new WorkerAgent(
  {
    coordinatorUrl: 'http://127.0.0.1:4310',
    name: 'Native acceptance',
    stateDir: join(directory, 'state'),
    workspaces: { scratch: directory },
    commands: {},
    engines,
  },
  { send: (frame) => frames.push(frame) },
);
const outcomes: {
  engine: Engine;
  passed: boolean;
  sessionId: string | undefined;
  verified: string[];
}[] = [];
try {
  for (const engine of Object.keys(engines) as Engine[]) {
    const marker = `marker-${randomUUID()}`;
    const firstId = randomUUID();
    await worker.execute(
      {
        id: firstId,
        kind: 'agent',
        engine,
        botId: 'native-acceptance',
        workspaceId: 'scratch',
        prompt: `Remember this exact marker: ${marker}. Reply exactly BOTROOM_NATIVE_OK. Do not call tools or change files.`,
        deadline: Date.now() + 90000,
      },
      1,
    );
    const first = frames.find(
      (f) => f.type === 'complete' && f.jobId === firstId,
    ) as NativeComplete;
    assert.equal(first.status, 'completed', JSON.stringify(first.result));
    assert.match(first.result.output, /BOTROOM_NATIVE_OK/);
    const secondId = randomUUID();
    await worker.execute(
      {
        id: secondId,
        kind: 'agent',
        engine,
        botId: 'native-acceptance',
        workspaceId: 'scratch',
        sessionId: first.result.sessionId,
        prompt:
          'What exact marker did I ask you to remember? Reply only that marker. Do not call tools.',
        deadline: Date.now() + 90000,
      },
      1,
    );
    const second = frames.find(
      (f) => f.type === 'complete' && f.jobId === secondId,
    ) as NativeComplete;
    assert.equal(second.status, 'completed', JSON.stringify(second.result));
    assert.equal(second.result.sessionId, first.result.sessionId);
    assert.ok(
      second.result.output.includes(marker),
      'Follow-up must resume the original native context',
    );
    outcomes.push({
      engine,
      passed: true,
      sessionId: second.result.sessionId,
      verified: [
        'subscription reply',
        'structured stream',
        'worker execution',
        'exact native session resume',
        'remembered context',
      ],
    });
  }
  console.log(JSON.stringify(outcomes, null, 2));
} finally {
  await worker.close();
  await rm(directory, { recursive: true, force: true });
}
