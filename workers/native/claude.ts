import { randomUUID } from 'node:crypto';
import { cappedText, jsonLines, runProcess, spawnManaged } from '../process.ts';
import type { ManagedProcess, ProcessOptions } from '../process.ts';
import { approvalGate } from './approval-gate.ts';
import type { ApprovalGate, ApprovalReply } from './approval-gate.ts';
import type { ClaudeAuthStatus, ClaudeMessage } from './cli-messages.ts';
import { SUBSCRIPTIONS, identifier, modelName, object, optionalText } from './records.ts';
import type { NativeJob, NativeResult, NativeRun, TokenUsage, TransitionRule } from './records.ts';
import { claudeUsage } from './usage.ts';

type ClaudeFinal = {
  failed: boolean;
  output: string;
  permissionDenials: number;
  usage: TokenUsage | null;
};

const CLAUDE_FLAGS = ['--setting-sources', ''];

const CLAUDE_HOST_PHASES = Object.freeze([
  'starting',
  'initialized',
  'confirmed',
  'resulted',
] as const);
export type ClaudeHostPhase = (typeof CLAUDE_HOST_PHASES)[number];
export const claudeHostTransitions = Object.freeze({
  initialize: Object.freeze({ from: Object.freeze(['starting'] as const), to: 'initialized' }),
  confirm: Object.freeze({
    from: Object.freeze(['initialized', 'confirmed', 'resulted'] as const),
    to: 'confirmed',
  }),
  request: Object.freeze({
    from: Object.freeze(['confirmed', 'resulted'] as const),
    to: 'confirmed',
  }),
  result: Object.freeze({
    from: Object.freeze(['starting', 'initialized', 'confirmed'] as const),
    to: 'resulted',
  }),
});
export type ClaudeHostEvent = keyof typeof claudeHostTransitions;
function nextClaudeHostPhase(
  event: ClaudeHostEvent,
  phase: ClaudeHostPhase,
): ClaudeHostPhase | null {
  const rule: Required<TransitionRule<ClaudeHostPhase>> | undefined = claudeHostTransitions[event];
  if (!rule?.from.includes(phase)) return null;
  return CLAUDE_HOST_PHASES.indexOf(rule.to) > CLAUDE_HOST_PHASES.indexOf(phase) ? rule.to : phase;
}

export async function claudeReadiness(binary: string, options: ProcessOptions) {
  const version = await runProcess(binary, ['--version'], options);
  const match = version.stdout.match(/\b(\d+)\.(\d+)\.(\d+)\b/);
  if (
    version.exitCode !== 0 ||
    !match ||
    Number(match[1]) < 2 ||
    (Number(match[1]) === 2 && Number(match[2]) === 0) ||
    (Number(match[1]) === 2 && Number(match[2]) === 1 && Number(match[3]) < 259)
  ) {
    throw new Error('Claude Code >=2.1.259 is required for unattended streaming');
  }
  const status = await runProcess(binary, [...CLAUDE_FLAGS, 'auth', 'status'], options);
  let auth: ClaudeAuthStatus;
  try {
    auth = JSON.parse(status.stdout);
  } catch {}
  if (
    status.exitCode !== 0 ||
    !auth?.loggedIn ||
    auth.authMethod !== 'claude.ai' ||
    !SUBSCRIPTIONS.has(auth.subscriptionType?.toLowerCase())
  ) {
    throw new Error('Claude requires an entitled claude.ai subscription login');
  }
  return version.stdout.trim().slice(0, 100);
}

export async function runClaude(
  binary: string,
  job: NativeJob,
  { cwd, signal, env, onEvent, onSession, requestApproval }: NativeRun,
): Promise<NativeResult> {
  const options = { cwd, signal, deadline: job.deadline, env };
  await claudeReadiness(binary, {
    ...options,
    deadline: Math.min(job.deadline, Date.now() + 15000),
  });
  const sessionId = job.sessionId || randomUUID();
  if (
    requestApproval &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sessionId)
  )
    throw new Error('Claude requires an exact UUID session');
  onSession(sessionId);
  const args = [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--permission-mode',
    requestApproval ? 'manual' : 'dontAsk',
    '--permission-prompts',
    requestApproval ? 'host' : 'none',
    ...(job.fullAccess ? [] : [...CLAUDE_FLAGS, '--strict-mcp-config']),
    ...(job.sessionId ? ['--resume', sessionId] : ['--session-id', sessionId]),
  ];
  if (job.model) args.push('--model', job.model);
  if (requestApproval)
    args.push('--input-format', 'stream-json', '--permission-prompt-tool', 'stdio');
  const output = cappedText();
  let final: ClaudeFinal | undefined;
  let failure: Error | undefined;
  let handle: ManagedProcess;
  let model = modelName(job.model);
  let phase: ClaudeHostPhase = requestApproval ? 'starting' : 'initialized';
  const initializeId = `initialize-${randomUUID()}`;
  const interruptId = `interrupt-${randomUUID()}`;
  const send: (message: unknown) => void = (message) => {
    if (!handle.child.stdin.destroyed && !handle.child.stdin.writableEnded)
      handle.child.stdin.write(`${JSON.stringify(message)}\n`);
  };
  const gate =
    requestApproval &&
    approvalGate('claude', {
      requestApproval,
      onEvent,
      session: () => sessionId,
      active: () =>
        !signal?.aborted &&
        Date.now() < job.deadline &&
        handle.child.exitCode === null &&
        handle.child.signalCode === null,
      cancel: (reason) => handle.cancel(reason),
    });
  function control(message: ClaudeMessage) {
    if (message.type === 'control_response') {
      const response = message.response;
      if (response?.request_id === interruptId) return;
      const next = nextClaudeHostPhase('initialize', phase);
      if (
        response?.request_id !== initializeId ||
        !next ||
        response.subtype !== 'success' ||
        !object(response.response)
      ) {
        return (gate as ApprovalGate).reject(
          'Claude host initialization failed or returned an unexpected control response; update the CLI and retry.',
        );
      }
      phase = next;
      send({
        type: 'user',
        session_id: sessionId,
        parent_tool_use_id: null,
        client_composed: true,
        message: { role: 'user', content: job.prompt },
      });
      return;
    }
    if (message.type === 'control_cancel_request') {
      return (gate as ApprovalGate).reject(
        'Claude withdrew an approval request; resubmit the task for a fresh review.',
      );
    }
    const request = message.request;
    const reply: ApprovalReply = (allow) =>
      send({
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: message.request_id,
          response: allow
            ? { behavior: 'allow', updatedInput: request.input }
            : {
                behavior: 'deny',
                message: 'Botroom owner approval denied or unavailable',
                interrupt: true,
              },
        },
      });
    if (
      !identifier(message.request_id) ||
      !nextClaudeHostPhase('request', phase) ||
      !object(request) ||
      request.subtype !== 'can_use_tool'
    ) {
      send({
        type: 'control_response',
        response: {
          subtype: 'error',
          request_id: message.request_id,
          error: 'Unsupported or out-of-context Claude host request',
        },
      });
      return (gate as ApprovalGate).reject(
        'Unsupported or out-of-context Claude host request; only initialized can_use_tool requests can be reviewed.',
      );
    }
    if (
      !identifier(request.tool_name) ||
      !identifier(request.tool_use_id) ||
      !object(request.input) ||
      !optionalText(request.decision_reason) ||
      (request.session_id !== undefined && request.session_id !== sessionId)
    ) {
      return (gate as ApprovalGate).reject(
        'Claude tool approval is missing exact tool input/identity or has a mismatched session; update the CLI and retry.',
        reply,
      );
    }
    (gate as ApprovalGate).request(
      {
        engine: 'claude',
        kind: 'tool',
        nativeRequestId: message.request_id,
        sessionId,
        details: {
          toolName: request.tool_name,
          input: request.input,
          toolUseId: request.tool_use_id,
          cwd,
          reason: request.decision_reason ?? null,
        },
      },
      reply,
    );
  }
  const parser = jsonLines<ClaudeMessage>(
    (message) => {
      if (
        (gate ? message.session_id !== undefined : Boolean(message.session_id)) &&
        message.session_id !== sessionId
      )
        throw new Error('Claude session mismatch');
      if (
        gate &&
        ['control_request', 'control_response', 'control_cancel_request'].includes(
          message.type as string,
        )
      )
        return control(message);
      if (message.type === 'system' && message.subtype === 'init') {
        if (message.apiKeySource && message.apiKeySource !== 'none')
          throw new Error('Unexpected Claude API credentials');
        const confirmed = nextClaudeHostPhase('confirm', phase);
        if (
          gate &&
          (!confirmed ||
            message.session_id !== sessionId ||
            (message.permissionMode &&
              message.permissionMode !== 'default' &&
              message.permissionMode !== 'manual'))
        ) {
          return gate.reject(
            'Claude did not confirm the requested session and manual permission mode; update the CLI and retry.',
          );
        }
        phase = confirmed ?? phase;
        model = modelName(message.model) ?? model;
        onEvent('session', {
          engine: 'claude',
          sessionId,
          model: message.model,
          mode: { permission: message.permissionMode },
        });
      } else if (message.type === 'stream_event' && message.event?.delta?.type === 'text_delta') {
        const text = output.append(message.event.delta.text || '');
        if (text) onEvent('text_delta', { text });
      } else if (message.type === 'assistant') {
        for (const block of message.message?.content || []) {
          if (block.type === 'tool_use')
            onEvent('tool', { name: String(block.name).slice(0, 100) });
        }
      } else if (message.type === 'result') {
        const resulted = nextClaudeHostPhase('result', phase);
        if (!resulted) return;
        if (gate?.waiting)
          gate.reject('Claude reported completion with an unanswered approval; resubmit the task.');
        phase = resulted;
        final = {
          failed: Boolean(message.is_error) || message.subtype !== 'success',
          output: typeof message.result === 'string' ? message.result : output.text,
          permissionDenials: Array.isArray(message.permission_denials)
            ? message.permission_denials.length
            : 0,
          usage: claudeUsage(message.usage),
        };
        if (gate) {
          gate.close();
          handle.child.stdin.end();
        }
      } else if (message.type === 'system' && message.subtype === 'permission_denied') {
        onEvent('approval_denied', { engine: 'claude' });
      }
    },
    (error) => {
      failure = error;
      gate?.reject(
        'Invalid, oversized, or mismatched Claude host stream; update the CLI and retry.',
      );
      handle.cancel('protocol_error');
    },
  );
  handle = spawnManaged(binary, args, {
    ...options,
    ...(gate
      ? {
          interrupt: () => {
            send({
              type: 'control_request',
              request_id: interruptId,
              request: { subtype: 'interrupt' },
            });
            return true;
          },
        }
      : { input: job.prompt }),
    onStdout: parser.write,
  });
  if (gate)
    send({
      type: 'control_request',
      request_id: initializeId,
      request: { subtype: 'initialize', hooks: null },
    });
  const processResult = await handle.done;
  parser.end();
  gate?.close();
  const finalOutput = cappedText();
  finalOutput.append(final?.output || output.text);
  return {
    engine: 'claude',
    sessionId,
    output: finalOutput.text,
    truncated: finalOutput.truncated || output.truncated || processResult.truncated,
    exitCode: processResult.exitCode,
    reason: gate?.reason || processResult.reason,
    failed: Boolean(
      gate?.reason ||
      (gate && processResult.reason) ||
      failure ||
      !final ||
      final.failed ||
      processResult.exitCode !== 0,
    ),
    permissionDenials: Math.max(final?.permissionDenials || 0, gate?.denials || 0),
    usage: final?.usage ?? null,
    model,
  };
}
