import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { runProcess, sanitizedEnv } from '../process.ts';
import type { WorkerAgent } from '../agent.ts';
import type { ReportedBoundary } from './messages.ts';

const BOUNDARY_RECHECK_MS = 60 * 60_000;
const CHILD_DEADLINE_MS = 8_000;
const REFUSED = 3;
const DIAL = `const s=require('node:net').connect(Number(process.argv[1]),'127.0.0.1');s.on('connect',()=>s.end(process.argv[2]));s.on('error',()=>process.exit(${REFUSED}));s.on('close',()=>process.exit(0));`;

export async function measureBoundary(now: () => number = Date.now): Promise<ReportedBoundary> {
  const nonce = randomBytes(16).toString('hex');
  let seen = false;
  const listener = createServer((socket) => {
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      if (chunk.includes(nonce)) seen = true;
    });
    socket.on('error', () => {});
  });
  try {
    await new Promise<void>((resolve, reject) => {
      listener.once('error', reject);
      listener.listen(0, '127.0.0.1', resolve);
    });
    const { port } = listener.address() as AddressInfo;
    const result = await runProcess(process.execPath, ['-e', DIAL, String(port), nonce], {
      env: sanitizedEnv(),
      deadline: Date.now() + CHILD_DEADLINE_MS,
      outputLimit: 1024,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const directSocket = seen ? 'open' : result.exitCode === REFUSED ? 'blocked' : 'unknown';
    return { directSocket, checkedAt: now() };
  } catch {
    return { directSocket: 'unknown', checkedAt: now() };
  } finally {
    listener.close();
  }
}

export async function boundary(agent: WorkerAgent, force = false): Promise<ReportedBoundary> {
  const kept = agent.boundaryAnswer;
  if (!force && kept && Date.now() - kept.checkedAt < BOUNDARY_RECHECK_MS) return kept;
  agent.boundaryPending ??= measureBoundary().then(
    (answer) => {
      agent.boundaryAnswer = answer;
      agent.boundaryPending = null;
      return answer;
    },
    (error) => {
      agent.boundaryPending = null;
      throw error;
    },
  );
  return agent.boundaryPending;
}
