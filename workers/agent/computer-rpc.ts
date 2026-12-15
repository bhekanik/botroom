import WebSocket from 'ws';
import { VIEW_FRAME_LIMIT } from '../computer-host/viewer.ts';
import type { WorkerAgent } from '../agent.ts';
import type { ComputerReply, ReceivedMessage, WorkerMessage } from './messages.ts';
import type { CoordinatorSocket, StoredCredentials } from './state.ts';

const COMPUTER_FRAME_LIMIT = 60 * 1024;
const COMPUTER_CHUNK_BYTES = 36 * 1024;
type HostFailure = {
  code: string;
  definitive?: unknown;
  reason: string;
  largest: unknown[];
  denials: unknown[];
  crossings: unknown[];
};

export async function computerCall(
  agent: WorkerAgent,
  message: ReceivedMessage,
  socket: CoordinatorSocket | null,
) {
  const { id } = message;
  if (typeof id !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(id)) return;
  let reply: ComputerReply;
  try {
    if (!agent.computers)
      throw Object.assign(new Error('computer_host_disabled'), {
        code: 'computer_host_disabled',
        definitive: true,
      });
    if (message.op === 'placeFile')
      message = {
        ...message,
        args: { ...message.args, data: agent.fileInputs.take(socket, id, message.input) },
      };
    reply = {
      type: 'computer_result',
      id,
      ok: true,
      result: await agent.computers.handle(message, {
        dialView: (ticket) => dialView(agent, ticket),
      }),
    };
  } catch (error) {
    const code =
      typeof (error as HostFailure).code === 'string' &&
      /^[a-z0-9_]{1,80}$/.test((error as HostFailure).code)
        ? (error as HostFailure).code
        : 'computer_host_error';
    reply = {
      type: 'computer_result',
      id,
      ok: false,
      error: code,
      ...((error as HostFailure).definitive === true ? { definitive: true } : {}),
      ...(typeof (error as HostFailure).reason === 'string'
        ? { reason: (error as HostFailure).reason }
        : {}),
      ...(Array.isArray((error as HostFailure).largest)
        ? { largest: (error as HostFailure).largest.slice(0, 10) }
        : {}),
      ...(Array.isArray((error as HostFailure).denials) && (error as HostFailure).denials.length
        ? { denials: (error as HostFailure).denials.slice(0, 50) }
        : {}),
      ...(Array.isArray((error as HostFailure).crossings) && (error as HostFailure).crossings.length
        ? { crossings: (error as HostFailure).crossings.slice(0, 4000) }
        : {}),
    };
  }
  await agent.sendComputerReply(reply, socket);
}

function dialView(agent: WorkerAgent, ticket: string): WebSocket {
  const url = new URL('/api/worker/view', agent.config.coordinatorUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const { workerId, token } = agent.credentials as StoredCredentials;
  url.searchParams.set('workerId', workerId);
  url.searchParams.set('ticket', ticket);
  return new WebSocket(url, {
    headers: { Authorization: `Bearer ${token}` },
    maxPayload: VIEW_FRAME_LIMIT,
    handshakeTimeout: 10000,
    followRedirects: false,
  });
}

export async function sendComputerReply(
  agent: WorkerAgent,
  reply: ComputerReply,
  socket: CoordinatorSocket | null,
) {
  if (socket && agent.socket !== socket) return;
  if (Buffer.byteLength(JSON.stringify(reply)) <= COMPUTER_FRAME_LIMIT) {
    await agent.sendAwaited(reply, socket);
    return;
  }
  const { type, id, ok, result, ...failure } = reply;
  const { denials, crossings, ...head } = failure;
  const bytes = Buffer.from(JSON.stringify(ok ? result : { denials, crossings }));
  let index = 0;
  for (let offset = 0; offset < bytes.length; offset += COMPUTER_CHUNK_BYTES) {
    const data = bytes.subarray(offset, offset + COMPUTER_CHUNK_BYTES).toString('base64');
    if (!(await agent.sendAwaited({ type: 'computer_chunk', id, index: index++, data }, socket)))
      return;
  }
  await agent.sendAwaited({ type, id, ok, ...(ok ? {} : head), chunks: index }, socket);
}

export function sendAwaited(
  agent: WorkerAgent,
  message: WorkerMessage,
  socket: CoordinatorSocket | null,
): Promise<boolean> {
  if (agent.closed) return Promise.resolve(false);
  if (agent.sendOverride) {
    agent.sendOverride(message);
    return Promise.resolve(true);
  }
  if (!socket || agent.socket !== socket || socket.readyState !== WebSocket.OPEN)
    return Promise.resolve(false);
  return new Promise((done) =>
    socket.send(JSON.stringify(message), (error) => {
      if (error) {
        socket.terminate();
        done(false);
      } else done(true);
    }),
  );
}
