import { createHash, randomUUID } from 'node:crypto';
import {
  COMPUTER_FILE_CHUNK_BYTES,
  COMPUTER_FILE_RESULT_BYTES,
} from '../../workers/protocol/computer-files.ts';
import { ComputerError } from './manager.ts';
import { largestOf } from './home-full.ts';
import type { HostCapacity } from './host-placement.ts';
import type { WorkerHostProvider } from './worker-host.ts';

type HostSocket = {
  readyState: number;
  send(data: string, done?: (error?: Error | null) => void): void;
};
type HostMessage = {
  id?: unknown;
  type?: unknown;
  index?: unknown;
  data?: unknown;
  ok?: unknown;
  error?: unknown;
  chunks?: unknown;
  reason?: unknown;
  largest?: unknown;
  definitive?: unknown;
  result?: unknown;
};
type PendingCall = {
  workerId: string;
  socket: HostSocket;
  resolve(value: unknown): void;
  reject(error: unknown): void;
  timer: NodeJS.Timeout;
  chunks: Buffer[];
  bytes: number;
  resultLimit: number;
};
type HostResult = Record<string, unknown> | null | undefined;
type HostReplies = {
  capacity: HostCapacity | null | undefined;
  validate: HostResult;
  inspect: HostResult;
  snapshot: HostResult;
  listSnapshots: { id?: unknown }[];
  readFile: { bytes: number; data: string; name: string; hash: string };
};
type HostReply<Op extends string> = Op extends keyof HostReplies ? HostReplies[Op] : unknown;

const CALL_LIMIT_MS = 30_000;
const RESULT_LIMIT = 12 * 1024 * 1024;

const definitive = (code: string) => Object.assign(new ComputerError(code), { definitive: true });
const invalid = () => new ComputerError('invalid_computer_result');

export function call<Op extends string>(
  provider: WorkerHostProvider,
  workerId: string,
  op: Op,
  args: Record<string, unknown>,
  deadline = provider.now() + CALL_LIMIT_MS,
  {
    input = null,
    assertCurrent = () => {},
  }: { input?: Buffer | null; assertCurrent?: () => void } = {},
): Promise<HostReply<Op>> {
  if (!provider.workspace) return Promise.reject(definitive('computer_workspace_unbound'));
  if (!provider.hosts().some((host) => host.id === workerId))
    return Promise.reject(definitive('computer_host_unavailable'));
  const socket = provider.execution.connections.get(workerId);
  if (socket?.readyState !== 1) return Promise.reject(definitive('computer_host_unavailable'));
  const timeoutMs = Math.min(CALL_LIMIT_MS, deadline - provider.now());
  if (!(timeoutMs > 0)) return Promise.reject(definitive('deadline_exceeded'));
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => provider.settle(id, new ComputerError('computer_host_timeout')),
      timeoutMs,
    );
    provider.pending.set(id, {
      workerId,
      socket,
      resolve,
      reject,
      timer,
      chunks: [],
      bytes: 0,
      resultLimit: op === 'readFile' ? COMPUTER_FILE_RESULT_BYTES : RESULT_LIMIT,
    });
    const request = {
      type: 'computer',
      id,
      op,
      timeoutMs,
      args: { ...args, workspace: provider.workspace },
    };
    if (input) {
      const send = (message: unknown) =>
        new Promise<void>((done, failed) =>
          socket.send(JSON.stringify(message), (error) => (error ? failed(error) : done())),
        );
      void (async () => {
        const current = () => {
          assertCurrent();
          if (!provider.pending.has(id) || provider.execution.connections.get(workerId) !== socket)
            throw new ComputerError('computer_host_disconnected');
        };
        let index = 0;
        for (
          let offset = 0;
          offset < input.length || index === 0;
          offset += COMPUTER_FILE_CHUNK_BYTES
        ) {
          current();
          await send({
            type: 'computer_file_chunk',
            id,
            index: index++,
            data: input.subarray(offset, offset + COMPUTER_FILE_CHUNK_BYTES).toString('base64'),
          });
        }
        current();
        await send({
          ...request,
          input: {
            bytes: input.length,
            hash: createHash('sha256').update(input).digest('hex'),
            chunks: index,
          },
        });
      })().catch((error) => provider.settle(id, error));
      return;
    }
    try {
      socket.send(JSON.stringify(request));
    } catch {
      provider.settle(id, definitive('computer_host_unavailable'));
    }
  });
}

export function settle(
  provider: WorkerHostProvider,
  id: string,
  error: unknown,
  value?: unknown,
): void {
  const call = provider.pending.get(id);
  if (!call) return;
  provider.pending.delete(id);
  clearTimeout(call.timer);
  if (error) call.reject(error);
  else call.resolve(value);
}

export function reply(
  provider: WorkerHostProvider,
  workerId: string,
  socket: HostSocket,
  message: HostMessage,
): void {
  const call = typeof message?.id === 'string' ? provider.pending.get(message.id) : null;
  if (!call || call.workerId !== workerId || call.socket !== socket) return;
  try {
    if (message.type === 'computer_chunk') {
      if (message.index !== call.chunks.length || typeof message.data !== 'string') throw invalid();
      const part = Buffer.from(message.data, 'base64');
      call.bytes += part.length;
      if (call.bytes > call.resultLimit) throw invalid();
      call.chunks.push(part);
      return;
    }
    if (message.ok !== true) {
      const code =
        typeof message.error === 'string' && /^[a-z0-9_]{1,80}$/.test(message.error)
          ? message.error
          : 'computer_host_error';
      let logs: { denials?: unknown; crossings?: unknown } | null = message as {
        denials?: unknown;
        crossings?: unknown;
      };
      if (message.chunks !== undefined) {
        try {
          logs =
            message.chunks === call.chunks.length
              ? JSON.parse(Buffer.concat(call.chunks).toString('utf8'))
              : null;
        } catch {
          logs = null;
        }
      }
      const reason =
        typeof message.reason === 'string' && /^[a-z_]{1,40}$/.test(message.reason)
          ? message.reason
          : null;
      const largest = largestOf(message.largest);
      throw Object.assign(
        new ComputerError(code),
        message.definitive === true ? { definitive: true } : {},
        Array.isArray(logs?.denials) ? { denials: logs.denials } : {},
        Array.isArray(logs?.crossings) ? { crossings: logs.crossings } : {},
        reason ? { reason } : {},
        largest ? { largest } : {},
      );
    }
    let result = message.result;
    if (message.chunks !== undefined) {
      if (
        !Number.isSafeInteger(message.chunks) ||
        (message.chunks as number) < 1 ||
        message.chunks !== call.chunks.length
      )
        throw invalid();
      try {
        result = JSON.parse(Buffer.concat(call.chunks).toString('utf8'));
      } catch {
        throw invalid();
      }
    } else if (call.chunks.length) throw invalid();
    provider.settle(message.id as string, null, result);
  } catch (error) {
    provider.settle(message.id as string, error instanceof ComputerError ? error : invalid());
  }
}

export function closed(provider: WorkerHostProvider, workerId: string, socket: HostSocket): void {
  for (const [id, call] of provider.pending) {
    if (call.workerId === workerId && call.socket === socket)
      provider.settle(id, new ComputerError('computer_host_disconnected'));
  }
}

export { definitive, invalid };
export type { HostMessage, HostReply, HostResult, HostSocket, PendingCall };
