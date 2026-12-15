import { sanitizedEnv } from './process.ts';
import { claudeReadiness, runClaude } from './native/claude.ts';
import {
  codexConnection,
  initialize,
  requireCodexSubscription,
} from './native/codex-connection.ts';
import { runCodex } from './native/codex.ts';
import type {
  NativeDefinition,
  NativeJob,
  NativeProbe,
  NativeProbeOptions,
  NativeResult,
  NativeRunOptions,
} from './native/records.ts';

export type {
  Engine,
  NativeApprovalRequest,
  NativeDefinition,
  NativeEventSink,
  NativeEventType,
  NativeJob,
  NativeProbe,
  NativeProbeOptions,
  NativeResult,
  NativeRunOptions,
  RequestApproval,
  TokenUsage,
} from './native/records.ts';
export { addCodexUsage, claudeUsage, codexUsageTracker } from './native/usage.ts';
export { approvalGate, approvalGateTransitions } from './native/approval-gate.ts';
export type { ApprovalGate, ApprovalGateEvent, ApprovalGatePhase } from './native/approval-gate.ts';
export { claudeHostTransitions } from './native/claude.ts';
export type { ClaudeHostEvent, ClaudeHostPhase } from './native/claude.ts';
export { codexModes, codexTurnTransitions } from './native/codex.ts';
export type { CodexTurnEvent, CodexTurnPhase } from './native/codex.ts';

export async function probeNative(
  engine: string,
  definition: NativeDefinition,
  { cwd, deadline = Date.now() + 15000, signal }: NativeProbeOptions = {},
): Promise<NativeProbe> {
  const options = { cwd, deadline, signal, env: sanitizedEnv() };
  try {
    if (engine === 'claude') {
      const version = await claudeReadiness(definition.binary, options);
      return { authenticated: true, version };
    }
    const connection = codexConnection(definition.binary, options);
    try {
      await initialize(connection);
      await requireCodexSubscription(connection);
      const models = await connection.request('model/list', { limit: 100 });
      return {
        authenticated: true,
        models: (models?.data || [])
          .map((model) => model.model || model.id)
          .filter((id) => typeof id === 'string')
          .slice(0, 100),
      };
    } finally {
      connection.cancel('probe_finished');
      await connection.finished;
    }
  } catch {
    return { authenticated: false };
  }
}

export async function runNative(
  engine: string,
  definition: NativeDefinition,
  job: NativeJob,
  {
    cwd,
    signal,
    env = sanitizedEnv(),
    onEvent = () => {},
    onSession = () => {},
    requestApproval,
    lease,
    onProgress,
  }: NativeRunOptions = {},
): Promise<NativeResult> {
  if (requestApproval !== undefined && typeof requestApproval !== 'function')
    throw new TypeError('requestApproval must be a function');
  if (engine === 'claude')
    return runClaude(definition.binary, job, {
      cwd,
      signal,
      env,
      onEvent,
      onSession,
      requestApproval,
    });
  if (engine === 'codex')
    return runCodex(definition.binary, job, {
      cwd,
      signal,
      env,
      onEvent,
      onSession,
      requestApproval,
      lease,
      onProgress,
    });
  throw new Error('Unconfigured native engine');
}
