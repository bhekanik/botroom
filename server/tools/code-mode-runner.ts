import { spawn } from 'node:child_process';
import { validateRoutineScriptSyntax } from './code-mode-store.ts';

export const CODE_MODE_LIMITS = Object.freeze({
  defaultTimeoutMs: 30_000,
  minTimeoutMs: 1_000,
  maxTimeoutMs: 60_000,
  maxToolCalls: 25,
  maxOutputBytes: 32_768,
  maxLogs: 50,
  maxLogBytes: 8_192,
  maxHeapMb: 128,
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

type ChildMessage =
  | { type: 'ready' }
  | { type: 'tool_call'; id: number; name: string; args: unknown }
  | { type: 'done'; result: unknown; logs: string[] }
  | { type: 'error'; error: string; step?: string; logs: string[] };

const SANDBOX_BOOTSTRAP = [
  'const vm = require("node:vm");',
  'const net = require("node:net");',
  'const tls = require("node:tls");',
  'const dgram = require("node:dgram");',
  'const dns = require("node:dns");',
  'const blockedNet = () => { throw new Error("Direct network access is disabled in code_mode. Call tools.* instead."); };',
  'net.Socket.prototype.connect = blockedNet;',
  'net.connect = blockedNet;',
  'net.createConnection = blockedNet;',
  'tls.connect = blockedNet;',
  'dgram.createSocket = blockedNet;',
  'dns.lookup = blockedNet;',
  'dns.resolve = blockedNet;',
  'if (dns.promises) { dns.promises.lookup = blockedNet; dns.promises.resolve = blockedNet; }',
  'globalThis.fetch = blockedNet;',
  'globalThis.WebSocket = blockedNet;',
  'let nextCallId = 1;',
  'const pending = new Map();',
  'let lastStep = undefined;',
  'function sendRpc(name, args) {',
  '  return new Promise((resolve, reject) => {',
  '    const id = nextCallId++;',
  '    lastStep = name;',
  '    pending.set(id, { resolve, reject });',
  '    process.send({ type: "tool_call", id, name, args });',
  '  });',
  '}',
  'process.on("message", async (msg) => {',
  '  if (!msg || typeof msg !== "object") return;',
  '  if (msg.type === "tool_result") {',
  '    const waiter = pending.get(msg.id);',
  '    if (!waiter) return;',
  '    pending.delete(msg.id);',
  '    if (msg.ok) waiter.resolve(msg.value);',
  '    else waiter.reject(new Error(msg.error || "Tool call failed."));',
  '    return;',
  '  }',
  '  if (msg.type !== "run") return;',
  '  const logs = [];',
  '  let logBytes = 0;',
  '  const maxLogs = msg.maxLogs || 50;',
  '  const maxLogBytes = msg.maxLogBytes || 8192;',
  '  const formatArg = (value) => {',
  '    if (typeof value === "string") return value;',
  '    try { return JSON.stringify(value); } catch { return String(value); }',
  '  };',
  '  const log = (...args) => {',
  '    if (logs.length >= maxLogs || logBytes >= maxLogBytes) return;',
  '    const line = args.map(formatArg).join(" ").slice(0, 512);',
  '    logBytes += Buffer.byteLength(line, "utf8");',
  '    logs.push(line);',
  '  };',
  '  const descriptors = Array.isArray(msg.tools) ? msg.tools : [];',
  '  const ctx = vm.createContext({',
  '    __rawInputJson: JSON.stringify(msg.input ?? {}),',
  '    __rawStateJson: JSON.stringify(msg.state ?? null),',
  '    __rawToolsJson: JSON.stringify(descriptors),',
  '    __log: log,',
  '    __invoke: (name, argsJson) => {',
  '      const parsed = argsJson ? JSON.parse(argsJson) : {};',
  '      return sendRpc(String(name), parsed).then((value) => JSON.stringify(value === undefined ? null : value));',
  '    },',
  '  }, { codeGeneration: { strings: false, wasm: false } });',
  '  try {',
  '    vm.runInContext([',
  '      "const { input, state, log, tools } = (() => {",',
  '      "  const hostLog = globalThis.__log;",',
  '      "  const hostInvoke = globalThis.__invoke;",',
  '      "  const parsedInput = JSON.parse(globalThis.__rawInputJson);",',
  '      "  const parsedState = JSON.parse(globalThis.__rawStateJson);",',
  '      "  const toolMeta = JSON.parse(globalThis.__rawToolsJson);",',
  '      "  delete globalThis.__rawInputJson;",',
  '      "  delete globalThis.__rawStateJson;",',
  '      "  delete globalThis.__rawToolsJson;",',
  '      "  delete globalThis.__log;",',
  '      "  delete globalThis.__invoke;",',
  '      "  const toolByName = new Map(toolMeta.map((entry) => [entry.name, entry]));",',
  '      "  const safeLog = (...args) => hostLog(...args);",',
  '      "  const call = async (name, args = {}) => {",',
  "      \"    if (typeof name !== 'string' || !name) throw new Error('Tool name must be a non-empty string.');\",",
  '      "    const serialized = JSON.stringify(args && typeof args === \'object\' ? args : {});",',
  '      "    const raw = await hostInvoke(name, serialized);",',
  '      "    return JSON.parse(raw);",',
  '      "  };",',
  '      "  const toolsProxy = new Proxy(Object.freeze({",',
  '      "    call,",',
  '      "    list: () => toolMeta.map((entry) => entry.name),",',
  '      "    describe: (name) => toolByName.get(String(name)) ?? null,",',
  '      "  }), {",',
  '      "    get(target, prop) {",',
  '      "      if (prop in target) return target[prop];",',
  '      "      if (typeof prop !== \'string\') return undefined;",',
  '      "      return (args = {}) => call(prop, args);",',
  '      "    },",',
  '      "  });",',
  '      "  return { input: parsedInput, state: parsedState, log: safeLog, tools: toolsProxy };",',
  '      "})();",',
  '    ].join("\\n"), ctx);',
  '    const rawResult = await vm.runInContext("(async () => {\\n" + msg.code + "\\n})()", ctx);',
  '    const normalized = rawResult === undefined ? null : JSON.parse(JSON.stringify(rawResult));',
  '    process.send({ type: "done", result: normalized, logs });',
  '  } catch (error) {',
  '    const message = error && typeof error === "object" && "message" in error ? String(error.message) : String(error);',
  '    process.send({ type: "error", error: message, step: lastStep, logs });',
  '  }',
  '});',
  'process.send({ type: "ready" });',
].join('\n');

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

    const child = spawn(
      process.execPath,
      [
        '--permission',
        '--no-addons',
        '--disallow-code-generation-from-strings',
        `--max-old-space-size=${CODE_MODE_LIMITS.maxHeapMb}`,
        '-e',
        SANDBOX_BOOTSTRAP,
      ],
      {
        env: {},
        stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      },
    );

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
      const msg = raw as ChildMessage;
      if (msg.type === 'ready') {
        child.send({
          type: 'run',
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
      if (msg.type === 'tool_call') {
        const callIndex = ++callsUsed;
        const toolName = String(msg.name ?? '');
        if (callIndex > maxToolCalls) {
          if (child.connected) {
            child.send({
              type: 'tool_result',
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
                  ? { type: 'tool_result', id: msg.id, ok: true, value: outcome.value }
                  : { type: 'tool_result', id: msg.id, ok: false, error: outcome.error },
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
                type: 'tool_result',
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
