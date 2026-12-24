import { SANDBOX_LIMITS, spawnSandbox } from './code-mode-sandbox.ts';
import type { SandboxMessage } from './code-mode-sandbox.ts';
import { validateRoutineScriptSyntax } from './code-mode-store.ts';

export const CODE_MODE_LIMITS = Object.freeze({
  defaultTimeoutMs: 30_000,
  minTimeoutMs: 1_000,
  maxTimeoutMs: 60_000,
  maxToolCalls: 25,
  maxOutputBytes: 32_768,
  ...SANDBOX_LIMITS,
});

export type CodeModeToolDescriptor = {
  name: string;
  description: string;
  parameters: unknown;
};

export type CodeModeToolCallOutcome =
  | { ok: true; value: unknown }
  | {
      ok: false;
      error: string;
      abort?: {
        status: string;
        tool: string;
        cardId?: string;
        reason?: string;
        destination?: string | string[] | null;
        notice?: string;
      };
    };

export type CodeModeTrailEntry = {
  tool: string;
  ok: boolean;
  durationMs: number;
  error?: string;
};

export type CodeModeRunInput = {
  code: string;
  input?: Record<string, unknown> | null;
  state?: unknown;
  timeoutMs?: number;
  maxToolCalls?: number;
  tools: readonly CodeModeToolDescriptor[];
  signal?: AbortSignal;
  callTool: (
    name: string,
    args: Record<string, unknown>,
    callIndex: number,
  ) => Promise<CodeModeToolCallOutcome>;
};

export type CodeModeRunResult =
  | {
      ok: true;
      result: unknown;
      logs: string[];
      toolCalls: number;
      trail: CodeModeTrailEntry[];
      durationMs: number;
    }
  | {
      ok: false;
      status?: string;
      tool?: string;
      cardId?: string;
      reason?: string;
      destination?: string | string[] | null;
      notice?: string;
      error: string;
      step?: string;
      logs: string[];
      toolCalls: number;
      trail: CodeModeTrailEntry[];
      durationMs: number;
    };

function clampTimeout(timeoutMs?: number): number {
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs))
    return CODE_MODE_LIMITS.defaultTimeoutMs;
  return Math.max(
    CODE_MODE_LIMITS.minTimeoutMs,
    Math.min(CODE_MODE_LIMITS.maxTimeoutMs, Math.round(timeoutMs)),
  );
}

function clampToolCalls(maxToolCalls?: number): number {
  if (typeof maxToolCalls !== 'number' || !Number.isFinite(maxToolCalls))
    return CODE_MODE_LIMITS.maxToolCalls;
  return Math.max(1, Math.min(CODE_MODE_LIMITS.maxToolCalls, Math.round(maxToolCalls)));
}

export async function runCodeMode(options: CodeModeRunInput): Promise<CodeModeRunResult> {
  const startedAt = Date.now();
  try {
    validateRoutineScriptSyntax(options.code);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      logs: [],
      toolCalls: 0,
      trail: [],
      durationMs: Date.now() - startedAt,
    };
  }
  const timeoutMs = clampTimeout(options.timeoutMs);
  const maxToolCalls = clampToolCalls(options.maxToolCalls);
  if (options.signal?.aborted) {
    return {
      ok: false,
      error: 'Code mode execution was aborted before starting.',
      logs: [],
      toolCalls: 0,
      trail: [],
      durationMs: Date.now() - startedAt,
    };
  }

  return new Promise<CodeModeRunResult>((resolve) => {
    let settled = false;
    let callsUsed = 0;
    const trail: CodeModeTrailEntry[] = [];
    const stderrChunks: string[] = [];

    const child = spawnSandbox();

    const finish = (outcome: CodeModeRunResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      if (!child.killed && child.exitCode === null) {
        try {
          child.kill('SIGKILL');
        } catch {}
      }
      resolve(outcome);
    };

    const onAbort = () => {
      finish({
        ok: false,
        error: 'Code mode execution was aborted.',
        logs: [],
        toolCalls: callsUsed,
        trail,
        durationMs: Date.now() - startedAt,
      });
    };

    const timer = setTimeout(() => {
      finish({
        ok: false,
        error: `Script timed out after ${timeoutMs}ms.`,
        logs: [],
        toolCalls: callsUsed,
        trail,
        durationMs: Date.now() - startedAt,
      });
    }, timeoutMs);
    timer.unref();
    options.signal?.addEventListener('abort', onAbort, { once: true });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrChunks.join('').length < 2048) stderrChunks.push(chunk.toString('utf8'));
    });

    child.on('error', (error) => {
      finish({
        ok: false,
        error: `Sandbox process failed to start: ${error.message}`,
        logs: [],
        toolCalls: callsUsed,
        trail,
        durationMs: Date.now() - startedAt,
      });
    });

    child.on('exit', (code, signal) => {
      if (settled) return;
      const detail = stderrChunks.join('').trim();
      finish({
        ok: false,
        error: detail
          ? `Sandbox exited unexpectedly (${signal ?? code}): ${detail.slice(0, 500)}`
          : `Sandbox exited unexpectedly (${signal ?? code}).`,
        logs: [],
        toolCalls: callsUsed,
        trail,
        durationMs: Date.now() - startedAt,
      });
    });

    child.on('message', (raw: unknown) => {
      if (settled || !raw || typeof raw !== 'object') return;
      const msg = raw as SandboxMessage;
      if (msg.type === 'ready') {
        child.send({
          type: 'run',
          durable: false,
          startedAt: Date.now(),
          code: options.code,
          input: options.input ?? {},
          state: options.state ?? null,
          tools: options.tools,
          maxLogs: CODE_MODE_LIMITS.maxLogs,
          maxLogBytes: CODE_MODE_LIMITS.maxLogBytes,
        });
        return;
      }
      if (msg.type === 'done') {
        let encoded: string;
        try {
          encoded = JSON.stringify(msg.result ?? null);
        } catch {
          finish({
            ok: false,
            error: 'Script return value must be JSON-serializable.',
            logs: Array.isArray(msg.logs) ? msg.logs : [],
            toolCalls: callsUsed,
            trail,
            durationMs: Date.now() - startedAt,
          });
          return;
        }
        if (Buffer.byteLength(encoded, 'utf8') > CODE_MODE_LIMITS.maxOutputBytes) {
          finish({
            ok: false,
            error: `Script output exceeds ${CODE_MODE_LIMITS.maxOutputBytes} bytes. Filter or summarize inside the script before returning.`,
            logs: Array.isArray(msg.logs) ? msg.logs : [],
            toolCalls: callsUsed,
            trail,
            durationMs: Date.now() - startedAt,
          });
          return;
        }
        finish({
          ok: true,
          result: msg.result ?? null,
          logs: Array.isArray(msg.logs) ? msg.logs : [],
          toolCalls: callsUsed,
          trail,
          durationMs: Date.now() - startedAt,
        });
        return;
      }
      if (msg.type === 'error') {
        finish({
          ok: false,
          error: msg.error || 'Script failed.',
          ...(msg.step ? { step: msg.step } : {}),
          logs: Array.isArray(msg.logs) ? msg.logs : [],
          toolCalls: callsUsed,
          trail,
          durationMs: Date.now() - startedAt,
        });
        return;
      }
      if (msg.type === 'call') {
        const callIndex = ++callsUsed;
        const toolName = String(msg.name ?? '');
        if (callIndex > maxToolCalls) {
          if (child.connected) {
            child.send({
              type: 'result',
              id: msg.id,
              ok: false,
              error: `Tool call limit (${maxToolCalls}) exceeded inside code_mode.`,
            });
          }
          return;
        }
        const args =
          msg.args && typeof msg.args === 'object' && !Array.isArray(msg.args)
            ? (msg.args as Record<string, unknown>)
            : {};
        const stepStart = Date.now();
        void options
          .callTool(toolName, args, callIndex)
          .then((outcome) => {
            if (settled) return;
            const stepDuration = Date.now() - stepStart;
            if (!outcome.ok && outcome.abort) {
              trail.push({
                tool: toolName,
                ok: false,
                durationMs: stepDuration,
                error: outcome.error,
              });
              finish({
                ok: false,
                status: outcome.abort.status,
                tool: outcome.abort.tool,
                ...(outcome.abort.cardId ? { cardId: outcome.abort.cardId } : {}),
                ...(outcome.abort.reason ? { reason: outcome.abort.reason } : {}),
                ...(outcome.abort.destination ? { destination: outcome.abort.destination } : {}),
                ...(outcome.abort.notice ? { notice: outcome.abort.notice } : {}),
                error: outcome.error,
                step: toolName,
                logs: [],
                toolCalls: callsUsed,
                trail,
                durationMs: Date.now() - startedAt,
              });
              return;
            }
            trail.push({
              tool: toolName,
              ok: outcome.ok,
              durationMs: stepDuration,
              ...(outcome.ok ? {} : { error: outcome.error }),
            });
            if (child.connected) {
              child.send(
                outcome.ok
                  ? { type: 'result', id: msg.id, ok: true, value: outcome.value }
                  : { type: 'result', id: msg.id, ok: false, error: outcome.error },
              );
            }
          })
          .catch((error) => {
            if (settled) return;
            const message = error instanceof Error ? error.message : String(error);
            trail.push({
              tool: toolName,
              ok: false,
              durationMs: Date.now() - stepStart,
              error: message,
            });
            if (child.connected) {
              child.send({
                type: 'result',
                id: msg.id,
                ok: false,
                error: message,
              });
            }
          });
      }
    });
  });
}
