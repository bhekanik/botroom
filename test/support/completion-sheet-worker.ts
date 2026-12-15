import { EventEmitter } from 'node:events';
import type { Runtime } from '../../server/runtime/compose.ts';
import type { WorkerMessage } from '../../server/execution/index.ts';
import { fake } from './fake.ts';

type Frame = { type: string; generation: number; job: { id: string; operation: string } };

export function completionSheetWorker(runtime: Runtime) {
  const { code } = runtime.execution.createEnrollment({
    capabilities: ['tool:gog', 'auth:gog'],
    botIds: ['*'],
    access: 'off',
    account: 'owner',
  });
  const { workerId } = runtime.execution.enroll({ code, name: 'Completion fixture' });
  let creations = 0;
  class Socket extends EventEmitter {
    readyState = 1;
    send(json: string) {
      const frame = JSON.parse(json) as Frame;
      if (frame.type !== 'execute') return;
      if (frame.job.operation !== 'sheet_create')
        throw new Error(`Unexpected fixture operation: ${frame.job.operation}`);
      const itemId = `1CompletionFixtureSheet${++creations}`;
      queueMicrotask(() =>
        runtime.execution.receive(
          workerId,
          fake<WorkerMessage>({
            type: 'complete',
            jobId: frame.job.id,
            generation: frame.generation,
            status: 'completed',
            result: {
              exitCode: 0,
              output: JSON.stringify({
                itemId,
                link: `https://docs.google.com/spreadsheets/d/${itemId}/edit`,
              }),
            },
          }),
        ),
      );
    }
    close() {
      this.readyState = 3;
      this.emit('close');
    }
  }
  runtime.execution.attach(workerId, new Socket());
  runtime.execution.receive(
    workerId,
    fake<WorkerMessage>({
      type: 'hello',
      version: 1,
      inventory: {
        capabilities: ['tool:gog'],
        connectors: { gog: { accounts: ['owner@example.com'] } },
        platform: 'test',
        resources: { freeMemory: 100, cpuLoad: 0 },
      },
    }),
  );
  return { creations: () => creations };
}
