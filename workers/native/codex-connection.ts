import { jsonLines, spawnManaged } from '../process.ts';
import type { ManagedProcess, ProcessOptions } from '../process.ts';
import type { CodexParams, CodexResult, CodexRpcMessage } from './cli-messages.ts';
import { SUBSCRIPTIONS } from './records.ts';

export type CodexSend = (message: Record<string, unknown>) => void;
type CodexNotify = (method: unknown, params: CodexParams) => void;
type CodexRequestHandler = (message: CodexRpcMessage, send: CodexSend) => void;
type RpcWaiter = { resolve: (result: CodexResult) => void; reject: (error: Error) => void };
export type CodexConnection = ReturnType<typeof codexConnection>;

const CODEX_FLAGS = [
  'app-server',
  '-c',
  'model_provider="openai"',
  '-c',
  'forced_login_method="chatgpt"',
];

export function codexConnection(
  binary: string,
  options: ProcessOptions,
  onNotification: CodexNotify = () => {},
  onRequest?: CodexRequestHandler,
) {
  let id = 0;
  const pending = new Map<unknown, RpcWaiter>();
  let parseError: Error | undefined;
  let processHandle: ManagedProcess;
  let closed = false;
  const send: CodexSend = (message) => {
    if (!closed && !processHandle.child.stdin.destroyed && !processHandle.child.stdin.writableEnded)
      processHandle.child.stdin.write(`${JSON.stringify(message)}\n`);
  };
  const parser = jsonLines<CodexRpcMessage>(
    (message) => {
      if (!message || typeof message !== 'object') throw new Error('Invalid RPC message');
      if (message.method && message.id !== undefined) {
        if (onRequest) {
          onRequest(message, send);
          return;
        }
        if (
          ['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(
            message.method as string,
          )
        ) {
          send({ id: message.id, result: { decision: 'decline' } });
        } else if (message.method === 'item/permissions/requestApproval') {
          send({ id: message.id, result: { permissions: {}, scope: 'turn' } });
        } else if (message.method === 'mcpServer/elicitation/request') {
          send({ id: message.id, result: { action: 'decline', content: null } });
        } else
          send({
            id: message.id,
            error: { code: -32601, message: 'Unattended worker denies interactive requests' },
          });
        onNotification('approval_denied', { method: message.method });
      } else if (message.id !== undefined) {
        const waiter = pending.get(message.id);
        if (waiter) {
          pending.delete(message.id);
          if (message.error)
            waiter.reject(
              new Error(
                `Codex RPC request failed: ${String(message.error.message || message.error.code || 'unknown error').slice(0, 400)}`,
              ),
            );
          else waiter.resolve(message.result);
        }
      } else if (message.method) onNotification(message.method, message.params || {});
    },
    (error) => {
      parseError = error;
      onNotification('protocol_error', {});
      processHandle.cancel('protocol_error');
    },
  );
  processHandle = spawnManaged(binary, CODEX_FLAGS, { ...options, onStdout: parser.write });
  const finished = processHandle.done.then((result) => {
    closed = true;
    parser.end();
    for (const waiter of pending.values())
      waiter.reject(parseError || new Error('Codex app-server exited'));
    pending.clear();
    return result;
  });
  return {
    ...processHandle,
    finished,
    send,
    request(method: string, params: Record<string, unknown> = {}) {
      if (closed) return Promise.reject(new Error('Codex app-server has already exited'));
      return new Promise<CodexResult>((resolve, reject) => {
        const requestId = ++id;
        pending.set(requestId, { resolve, reject });
        send({ id: requestId, method, params });
      });
    },
  };
}

export async function initialize(connection: CodexConnection) {
  await connection.request('initialize', {
    clientInfo: { name: 'botroom_worker', version: '0.1.0' },
  });
  connection.send({ method: 'initialized', params: {} });
}

export async function requireCodexSubscription(connection: CodexConnection) {
  const { account, requiresOpenaiAuth } = await connection.request('account/read', {
    refreshToken: true,
  });
  if (
    !requiresOpenaiAuth ||
    account?.type !== 'chatgpt' ||
    !SUBSCRIPTIONS.has(account.planType?.toLowerCase())
  ) {
    throw new Error('Codex requires an entitled ChatGPT subscription login');
  }
}
