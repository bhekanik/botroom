import { EventEmitter } from 'node:events';
import type { createRuntime } from '../../server/runtime/index.ts';
import type { WorkerMessage, WorkerSocket } from '../../server/execution/index.ts';

type Runtime = Awaited<ReturnType<typeof createRuntime>>;
type MailJob = { id: string; account: string };
type FixtureSocket = EventEmitter & Pick<WorkerSocket, 'readyState' | 'send' | 'close'>;

export function attachIndexedMail(
  runtime: Runtime,
  { accounts, failed = false }: { accounts: Record<string, unknown[]>; failed?: boolean },
) {
  const execution = runtime.execution,
    jobs: MailJob[] = [];
  const { code } = execution.createEnrollment({
    account: 'owner',
    capabilities: ['tool:mxr'],
    botIds: ['*'],
    access: 'off',
  });
  const worker = execution.enroll({ code, name: 'Fixture mail computer' });
  const socket = new EventEmitter() as FixtureSocket;
  socket.readyState = 1;
  socket.close = () => {
    socket.readyState = 3;
    socket.emit('close');
  };
  socket.send = (text) => {
    const frame = JSON.parse(text) as { type: string; generation: number; job: MailJob };
    if (frame.type !== 'execute') return;
    const job = frame.job;
    jobs.push(job);
    const headers = accounts[job.account] ?? [];
    queueMicrotask(() =>
      execution.receive(worker.workerId, {
        type: 'complete',
        jobId: job.id,
        generation: frame.generation,
        status: failed ? 'failed' : 'completed',
        result: failed
          ? { exitCode: 1, output: 'Synthetic mail index unavailable.' }
          : {
              exitCode: 0,
              output: JSON.stringify({ results: headers, paging: { has_more: false } }),
            },
      } as WorkerMessage),
    );
  };
  execution.attach(worker.workerId, socket);
  execution.receive(worker.workerId, {
    type: 'hello',
    version: 1,
    inventory: {
      capabilities: ['tool:mxr'],
      connectors: { mxr: { accounts: Object.keys(accounts) } },
      platform: 'fixture',
      resources: { freeMemory: 100, cpuLoad: 0 },
    },
  } as WorkerMessage);
  return { jobs };
}
