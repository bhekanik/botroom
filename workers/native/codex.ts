import { cappedText } from '../process.ts';
import { approvalGate } from './approval-gate.ts';
import type { ApprovalGate, ApprovalReply } from './approval-gate.ts';
import type { CodexRpcMessage, CodexTurn } from './cli-messages.ts';
import { codexConnection, initialize, requireCodexSubscription } from './codex-connection.ts';
import type { CodexConnection, CodexSend } from './codex-connection.ts';
import {
  APPROVAL_LIMIT,
  filePath,
  identifier,
  modelName,
  object,
  optionalText,
} from './records.ts';
import type { NativeJob, NativeResult, NativeRun, TokenUsage, TransitionRule } from './records.ts';
import { codexUsageTracker } from './usage.ts';

type CodexReviewItem = {
  type: unknown;
  turnId: unknown;
  changes?: unknown;
  command?: unknown;
  cwd?: unknown;
};

const CODEX_TURN_PHASES = Object.freeze(['connecting', 'turning', 'finished'] as const);
export type CodexTurnPhase = (typeof CODEX_TURN_PHASES)[number];
export const codexTurnTransitions = Object.freeze({
  start: Object.freeze({ from: Object.freeze(['connecting'] as const), to: 'turning' }),
  observe: Object.freeze({ from: Object.freeze(['turning', 'finished'] as const), to: 'turning' }),
  complete: Object.freeze({ from: Object.freeze(['turning'] as const), to: 'finished' }),
});
export type CodexTurnEvent = keyof typeof codexTurnTransitions;
function nextCodexTurnPhase(event: CodexTurnEvent, phase: CodexTurnPhase): CodexTurnPhase | null {
  const rule: Required<TransitionRule<CodexTurnPhase>> | undefined = codexTurnTransitions[event];
  if (!rule?.from.includes(phase)) return null;
  return CODEX_TURN_PHASES.indexOf(rule.to) > CODEX_TURN_PHASES.indexOf(phase) ? rule.to : phase;
}

export function codexModes(job: { writes?: unknown; fullAccess?: unknown } | null | undefined) {
  const writes = job?.writes === true;
  const networkAccess = writes || job?.fullAccess === true;
  return {
    sandbox: writes ? 'workspace-write' : 'read-only',
    approvalPolicy: 'on-request',
    sandboxPolicy: { type: writes ? 'workspaceWrite' : 'readOnly', networkAccess },
  };
}

export async function runCodex(
  binary: string,
  job: NativeJob,
  { cwd, signal, env, onEvent, onSession, requestApproval, onProgress, lease }: NativeRun,
): Promise<NativeResult> {
  const { sandbox, approvalPolicy, sandboxPolicy } = codexModes(job);
  const output = cappedText();
  let sessionId: unknown;
  let turnId: unknown;
  let terminal: CodexTurn | null | undefined;
  let usage: TokenUsage | null = null;
  const codexTurnUsage = codexUsageTracker();
  let model = modelName(job.model);
  let phase: CodexTurnPhase = 'connecting';
  let resolveTerminal: () => void;
  let incomingApprovals = 0;
  const items = new Map<unknown, CodexReviewItem>();
  const progressItems = new Map<string, string>();
  let connection: CodexConnection;
  const gate =
    requestApproval &&
    approvalGate('codex', {
      requestApproval,
      onEvent,
      session: () => sessionId,
      active: () =>
        !terminal &&
        !signal?.aborted &&
        Date.now() < (lease?.expiresAt ?? job.deadline) &&
        connection.child.exitCode === null &&
        connection.child.signalCode === null,
      cancel: (reason) => connection.cancel(reason),
    });
  const terminalPromise = new Promise<void>((resolve) => {
    resolveTerminal = resolve;
  });
  function approval(message: CodexRpcMessage, send: CodexSend) {
    const params = message.params;
    const reply: ApprovalReply = (allow) =>
      send({ id: message.id, result: { decision: allow ? 'accept' : 'decline' } });
    if (
      !['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(
        message.method as string,
      )
    ) {
      if (message.method === 'item/permissions/requestApproval')
        send({ id: message.id, result: { permissions: {}, scope: 'turn' } });
      else if (message.method === 'mcpServer/elicitation/request')
        send({ id: message.id, result: { action: 'decline', content: null } });
      else
        send({
          id: message.id,
          error: { code: -32601, message: 'Botroom denies unsupported interactive requests' },
        });
      return (gate as ApprovalGate).reject(
        'This Codex permission/control request is unsupported; use a bounded command or file-change task.',
      );
    }
    const item = items.get(params?.itemId);
    if (
      (!identifier(message.id) && !Number.isSafeInteger(message.id)) ||
      !object(params) ||
      params.threadId !== sessionId ||
      !identifier(turnId) ||
      params.turnId !== turnId ||
      !item ||
      item.turnId !== turnId ||
      !optionalText(params.reason)
    ) {
      return (gate as ApprovalGate).reject(
        'Codex approval does not match the active thread, turn, and started item; update the CLI and retry.',
        reply,
      );
    }
    if (item.type === 'oversized')
      return (gate as ApprovalGate).reject(
        'Exact Codex item review exceeds 16 KiB; split the command or file changes into smaller tasks.',
        reply,
      );
    let details: Record<string, unknown>;
    let kind: 'command' | 'file_change';
    if (message.method === 'item/commandExecution/requestApproval') {
      kind = 'command';
      const command = params.command ?? item.command;
      const commandCwd = params.cwd ?? item.cwd;
      if (
        item.type !== 'commandExecution' ||
        (params.kind != null && params.kind !== 'command') ||
        params.networkApprovalContext != null ||
        (params.environmentId != null && params.environmentId !== 'local') ||
        params.additionalPermissions != null ||
        (params.availableDecisions != null &&
          (!Array.isArray(params.availableDecisions) ||
            !params.availableDecisions.includes('accept'))) ||
        typeof command !== 'string' ||
        !command.trim() ||
        !filePath(commandCwd) ||
        command !== item.command ||
        commandCwd !== item.cwd
      ) {
        return (gate as ApprovalGate).reject(
          'Codex command review lacks an exact matching command/cwd or requests unsupported environment/network/stdin/extra permissions; split or resubmit the task.',
          reply,
        );
      }
      details = {
        command,
        cwd: commandCwd,
        reason: params.reason ?? null,
        turnId,
        itemId: params.itemId,
        ...(params.environmentId === 'local' ? { environmentId: 'local' } : {}),
      };
    } else {
      kind = 'file_change';
      if (
        params.grantRoot != null ||
        item.type !== 'fileChange' ||
        !Array.isArray(item.changes) ||
        !item.changes.length ||
        !item.changes.every(
          (change) =>
            object(change) &&
            filePath(change.path) &&
            object(change.kind) &&
            ['add', 'delete', 'update'].includes(change.kind.type as string) &&
            typeof change.diff === 'string' &&
            change.diff.length > 0 &&
            (change.kind.type !== 'update' ||
              change.kind.move_path == null ||
              filePath(change.kind.move_path)),
        )
      ) {
        return (gate as ApprovalGate).reject(
          'Codex file approval lacks complete per-file diffs or requests a session-wide write root; split or resubmit the edit.',
          reply,
        );
      }
      details = {
        changes: item.changes,
        reason: params.reason ?? null,
        turnId,
        itemId: params.itemId,
      };
    }
    (gate as ApprovalGate).request(
      { engine: 'codex', kind, nativeRequestId: String(message.id), sessionId, details },
      reply,
      () => items.get(params.itemId) === item && params.turnId === turnId,
    );
  }
  connection = codexConnection(
    binary,
    {
      cwd,
      signal,
      env,
      deadline: job.deadline,
      lease,
      interrupt: () => {
        if (!sessionId || !turnId || terminal) return false;
        connection.send({
          id: 'interrupt',
          method: 'turn/interrupt',
          params: { threadId: sessionId, turnId },
        });
        return true;
      },
    },
    (method, params) => {
      if (params.threadId && sessionId && params.threadId !== sessionId) return;
      if (
        gate &&
        ['turn/started', 'turn/completed'].includes(method as string) &&
        params.threadId !== sessionId
      )
        return;
      if (method === 'item/agentMessage/delta') {
        const text = output.append(params.delta || '');
        if (text) onEvent('text_delta', { text });
      } else if (method === 'item/started' || method === 'item/completed') {
        if (
          params.threadId === sessionId &&
          identifier(sessionId) &&
          identifier(turnId) &&
          params.turnId === turnId &&
          identifier(params.item?.id)
        ) {
          const id = params.item.id;
          if (
            method === 'item/started' &&
            progressItems.size < 128 &&
            ['commandExecution', 'fileChange', 'mcpToolCall'].includes(String(params.item.type))
          )
            progressItems.set(id, String(params.item.type));
          else if (method === 'item/completed' && progressItems.get(id) === params.item.type) {
            progressItems.delete(id);
            if (params.item.status === 'completed')
              onProgress?.({ engine: 'codex', sessionId, turnId, itemId: id });
          }
        }
        if (
          gate &&
          params.threadId === sessionId &&
          identifier(params.turnId) &&
          identifier(params.item?.id)
        ) {
          if (method === 'item/completed') items.delete(params.item.id);
          else if (items.size < 128) {
            const item = params.item;
            const review = {
              type: item.type,
              turnId: params.turnId,
              ...(item.type === 'fileChange'
                ? { changes: item.changes }
                : { command: item.command, cwd: item.cwd }),
            };
            items.set(
              item.id,
              Buffer.byteLength(JSON.stringify(review)) <= APPROVAL_LIMIT
                ? review
                : { type: 'oversized', turnId: params.turnId },
            );
          }
          gate.checkContext();
        }
        onEvent('native_item', { phase: method, type: params.item?.type, id: params.item?.id });
      } else if (
        method === 'thread/tokenUsage/updated' &&
        nextCodexTurnPhase('observe', phase) &&
        params.threadId === sessionId &&
        (!turnId || params.turnId === turnId)
      ) {
        usage = codexTurnUsage.update(params.tokenUsage);
      } else if (method === 'turn/started' && nextCodexTurnPhase('observe', phase))
        turnId ||= params.turn?.id;
      else if (
        method === 'turn/completed' &&
        nextCodexTurnPhase('complete', phase) &&
        (!turnId || params.turn?.id === turnId)
      ) {
        phase = nextCodexTurnPhase('complete', phase) as CodexTurnPhase;
        if (gate && (gate.waiting || incomingApprovals > 0))
          gate.reject('Codex reported completion with an unanswered approval; resubmit the task.');
        terminal = params.turn;
        gate?.close();
        resolveTerminal();
      } else if (method === 'approval_denied') onEvent(method, params);
      else if (method === 'protocol_error')
        gate?.reject('Invalid or oversized Codex host stream; update the CLI and retry.');
    },
    gate
      ? (message, send) => {
          incomingApprovals++;
          queueMicrotask(() => {
            incomingApprovals--;
            try {
              approval(message, send);
            } catch {
              gate.reject('Invalid Codex approval protocol; update the CLI and retry.');
            }
          });
        }
      : undefined,
  );
  try {
    await initialize(connection);
    await requireCodexSubscription(connection);
    const models = await connection.request('model/list', { limit: 100 });
    if (
      job.model &&
      !models?.data?.some((model) => model.model === job.model || model.id === job.model)
    ) {
      throw new Error('Requested Codex model is not available to this login');
    }
    const thread = await connection.request(job.sessionId ? 'thread/resume' : 'thread/start', {
      ...(job.sessionId ? { threadId: job.sessionId, excludeTurns: true } : {}),
      cwd,
      approvalPolicy,
      sandbox,
      modelProvider: 'openai',
      ...(job.model ? { model: job.model } : {}),
    });
    sessionId = thread?.thread?.id;
    model = model ?? modelName(thread?.model);
    if (
      typeof sessionId !== 'string' ||
      !sessionId ||
      (job.sessionId && sessionId !== job.sessionId)
    ) {
      throw new Error('Codex returned an invalid native session');
    }
    onSession(sessionId);
    onEvent('session', {
      engine: 'codex',
      sessionId,
      mode: { sandbox, approvalPolicy, networkAccess: sandboxPolicy.networkAccess },
    });
    phase = nextCodexTurnPhase('start', phase) as CodexTurnPhase;
    const turn = await connection.request('turn/start', {
      threadId: sessionId,
      cwd,
      approvalPolicy,
      sandboxPolicy,
      input: [{ type: 'text', text: job.prompt }],
    });
    if (gate && (!identifier(turn?.turn?.id) || (turnId && turnId !== turn.turn.id))) {
      gate.reject(
        'Codex turn/start response disagrees with the active turn; update the CLI and retry.',
      );
    }
    turnId ||= turn?.turn?.id;
    await Promise.race([terminalPromise, connection.finished]);
    const failed = Boolean(
      gate?.reason ||
      (gate && (signal?.aborted || Date.now() >= (lease?.expiresAt ?? job.deadline))) ||
      terminal?.status !== 'completed',
    );
    return {
      engine: 'codex',
      sessionId,
      output: output.text,
      truncated: output.truncated,
      exitCode: failed ? 1 : 0,
      failed,
      usage,
      model,
      reason:
        gate?.reason ||
        (signal?.aborted
          ? 'cancelled'
          : Date.now() >= (lease?.expiresAt ?? job.deadline)
            ? 'deadline'
            : null),
      ...(gate ? { permissionDenials: gate.denials } : {}),
      ...(terminal?.error?.message ? { error: String(terminal.error.message).slice(0, 500) } : {}),
      ...(!terminal ? { error: 'Codex app-server exited before reporting a terminal turn' } : {}),
    };
  } finally {
    gate?.close();
    connection.cancel('turn_finished');
    await connection.finished;
  }
}
