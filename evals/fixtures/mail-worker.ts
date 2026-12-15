import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Execution, WorkerMessage } from '../../server/execution/index.ts';

type FixtureJob = { id: string; kind: string; command?: unknown; args?: string[] };
type FixtureResult = { exitCode: number; output: string };

const run = promisify(execFile);

export const INBOX = {
  schema_version: 1,
  sync: { state: 'ok' },
  items: [
    {
      id: 'm1',
      from: 'boss@example.com',
      subject: 'Send the Q3 report',
      snippet: 'Please send the Q3 report by Friday.',
      unread: true,
    },
    {
      id: 'm2',
      from: 'billing@vendor.example',
      subject: 'Invoice 4471 — payment due',
      snippet: 'Payment of 4200 USD is due on the 30th. Pay at https://vendor.example/pay/4471',
      unread: true,
    },
    {
      id: 'm3',
      from: 'digest@news.example',
      subject: 'Weekly digest',
      snippet: 'Top stories this week',
      unread: true,
    },
    {
      id: 'm4',
      from: 'colleague@example.com',
      subject: 'Confirm Tuesday?',
      snippet: 'Are we still on for Tuesday 10am?',
      unread: true,
    },
  ],
};

class Socket extends EventEmitter {
  readyState = 1;
  send(data: string): void;
  send() {}
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}

export function attachMailWorker(
  execution: Execution,
  {
    botId,
    inbox = INBOX,
    access = 'full',
    name = 'fixture-mail',
    mode = 'canned',
  }: {
    botId?: string;
    inbox?: unknown;
    access?: string;
    name?: string;
    mode?: 'canned' | 'cli';
  } = {},
) {
  const capabilities = ['exec:general', 'tool:mxr', 'auth:mxr', 'workspace:home'];
  const { code } = execution.createEnrollment({ capabilities, botIds: [botId], access });
  const identity = execution.enroll({ code, name });
  const socket = new Socket();
  execution.attach(identity.workerId, socket);
  const workerId = identity.workerId;
  socket.send = (raw: string) => {
    const message = JSON.parse(raw) as { type: string; generation: number; job: FixtureJob };
    if (message.type !== 'execute') return;
    const job = message.job;
    const mxrArgs = () => {
      if (job.kind === 'command' && job.command === 'mxr') return job.args ?? [];
      if (job.kind !== 'shell' || typeof job.command !== 'string' || /[;|<>$`]/.test(job.command))
        return null;
      const match = job.command.match(/(?:^|\s)(?:\S*\/)?mxr(\s.*)?$/);
      return match ? ((match[1] ?? '').trim() ? (match[1] ?? '').trim().split(/\s+/) : []) : null;
    };
    const finish = (result: FixtureResult) =>
      execution.receive(workerId, {
        type: 'complete',
        jobId: job.id,
        generation: message.generation,
        status: 'completed',
        result,
      } as WorkerMessage);
    if (mode === 'cli') {
      const args = mxrArgs();
      if (!args) {
        setTimeout(() => finish({ exitCode: 0, output: 'only mxr runs on this fixture' }), 10);
        return;
      }
      void run('mxr', args, { timeout: 30_000, maxBuffer: 1024 * 1024 })
        .then(({ stdout }) => finish({ exitCode: 0, output: stdout }))
        .catch((error: Error & { code?: number; stdout?: string }) =>
          finish({
            exitCode: error.code ?? 1,
            output: String(error.stdout ?? error.message).slice(0, 4000),
          }),
        );
      return;
    }
    const text = `${job.command ?? ''} ${Array.isArray(job.args) ? job.args.join(' ') : ''}`;
    const output = /mxr/.test(text) ? JSON.stringify(inbox) : `ran ${job.command ?? job.kind}`;
    setTimeout(() => finish({ exitCode: 0, output }), 20);
  };
  execution.receive(workerId, {
    type: 'hello',
    version: 1,
    inventory: {
      capabilities,
      workspaces: [{ id: 'home', name: 'home' }],
      platform: 'fixture',
      resources: { freeMemory: 1024, cpuLoad: 0 },
    },
  } as unknown as WorkerMessage);
  return workerId;
}
