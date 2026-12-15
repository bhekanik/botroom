import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import type { ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import type { RuntimeLease } from './protocol/native-lease.ts';

export type CappedText = {
  append(value: unknown): string;
  readonly text: string;
  readonly truncated: boolean;
};
export type JsonLines = { write: (chunk: Buffer) => void; end: () => void };
export type ProcessOptions = {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  deadline: number;
  lease?: RuntimeLease;
  signal?: AbortSignal;
  input?: string | Buffer;
  onStdout?: (chunk: Buffer) => void;
  onStderr?: (chunk: Buffer) => void;
  interrupt?: () => unknown;
  graceMs?: number;
  outputLimit?: number;
};
export type ProcessResult = {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  reason: string | null;
  error: string | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
};
export type ManagedProcess = {
  child: ChildProcessByStdio<Writable, Readable, Readable>;
  done: Promise<ProcessResult>;
  cancel: (why?: string) => void;
};

export const OUTPUT_LIMIT = 128 * 1024;

export function sanitizedEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(source).filter(
      ([key, value]) =>
        typeof value === 'string' &&
        !/^(OPENAI_|ANTHROPIC_|CLAUDE_|CLAUDECODE$|CODEX_|GEMINI_|GOOGLE_|GCLOUD_|AWS_|AZURE_|BEDROCK_|VERTEX_|BOTROOM_|E2B_|INFISICAL_|AGENT_VAULT_|TAILSCALE_|TS_AUTHKEY$|OP_SERVICE_ACCOUNT_TOKEN$|OP_SESSION_|NODE_OPTIONS$|NODE_PATH$|SSH_AUTH_SOCK$|SSH_AGENT_PID$)/i.test(
          key,
        ) &&
        !/_(TOKEN|SECRET|PASSWORD|API_KEY)$/i.test(key),
    ),
  );
}

export function boundedArgs(args: unknown = []): string[] {
  if (
    !Array.isArray(args) ||
    args.length > 128 ||
    args.some(
      (arg) => typeof arg !== 'string' || arg.includes('\0') || Buffer.byteLength(arg) > 8192,
    ) ||
    args.reduce((sum, arg) => sum + Buffer.byteLength(arg), 0) > 32768
  ) {
    throw new Error('Arguments must be at most 128 bounded strings (32 KiB total)');
  }
  return [...args];
}

export function cappedText(limit = OUTPUT_LIMIT): CappedText {
  let text = '';
  let bytes = 0;
  let truncated = false;
  return {
    append(value) {
      const buffer = Buffer.from(String(value));
      const available = Math.max(0, limit - bytes);
      let part = buffer.subarray(0, available).toString('utf8');
      if (Buffer.byteLength(part) > available) part = part.slice(0, -1);
      text += part;
      bytes += Buffer.byteLength(part);
      truncated ||= buffer.length > available;
      return part;
    },
    get text() {
      return text;
    },
    get truncated() {
      return truncated;
    },
  };
}

export function jsonLines<Message = unknown>(
  onMessage: (message: Message) => void,
  onError: (error: Error) => void,
  limit = 256 * 1024,
): JsonLines {
  const decoder = new StringDecoder('utf8');
  let pending = '';
  let failed = false;
  function consume(text: string, end = false) {
    if (failed) return;
    pending += text;
    let index;
    while ((index = pending.indexOf('\n')) !== -1) {
      const line = pending.slice(0, index);
      pending = pending.slice(index + 1);
      if (Buffer.byteLength(line) > limit) return fail();
      if (line.trim()) {
        try {
          onMessage(JSON.parse(line));
        } catch {
          return fail();
        }
      }
    }
    if (Buffer.byteLength(pending) > limit) return fail();
    if (end && pending.trim()) return fail();
  }
  function fail() {
    failed = true;
    onError(new Error('Invalid or oversized native JSON stream'));
  }
  return {
    write: (chunk) => consume(decoder.write(chunk)),
    end: () => consume(decoder.end(), true),
  };
}

export function spawnManaged(
  binary: string,
  args: readonly string[],
  {
    cwd,
    env = sanitizedEnv(),
    deadline,
    lease,
    signal,
    input,
    onStdout = () => {},
    onStderr = () => {},
    interrupt,
    graceMs = 500,
    outputLimit = OUTPUT_LIMIT,
  }: ProcessOptions = {} as ProcessOptions,
): ManagedProcess {
  if (!Number.isSafeInteger(deadline) || deadline <= Date.now())
    throw new Error('Job deadline has expired');
  if (signal?.aborted) throw new Error('Job cancelled before spawn');
  const child = spawn(binary, args, {
    cwd,
    env,
    shell: false,
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const stdout = cappedText(outputLimit);
  const stderr = cappedText(outputLimit);
  let reason: string | null = null;
  let spawnError: NodeJS.ErrnoException | null = null;
  let closed = false;
  let escalation: NodeJS.Timeout | undefined;
  let force: NodeJS.Timeout | undefined;
  const kill: (sig: NodeJS.Signals) => void = (sig) => {
    if (!child.pid) return;
    try {
      process.kill(-child.pid, sig);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH')
        spawnError ||= error as NodeJS.ErrnoException;
    }
  };
  function cancel(why = 'cancelled') {
    if (closed || reason) return;
    reason = why;
    let nativeInterruptSent = false;
    try {
      nativeInterruptSent = interrupt?.() === true;
    } catch {}
    if (!nativeInterruptSent) kill('SIGINT');
    escalation = setTimeout(() => kill('SIGTERM'), graceMs);
    force = setTimeout(() => kill('SIGKILL'), graceMs * 2);
  }
  const abort = () => cancel('cancelled');
  signal?.addEventListener('abort', abort, { once: true });
  let timer: NodeJS.Timeout | undefined;
  const arm = () => {
    clearTimeout(timer);
    const left =
      Math.min(lease?.expiresAt ?? deadline, lease?.authorityExpiresAt ?? deadline) - Date.now();
    if (left <= 0) cancel('deadline');
    else timer = setTimeout(arm, Math.min(left, 2 ** 31 - 1));
  };
  arm();
  const unsubscribe = lease?.subscribe(arm);
  child.stdin.on('error', () => {});
  const consume =
    (capture: CappedText, callback: (chunk: Buffer) => void): ((chunk: Buffer) => void) =>
    (chunk) => {
      capture.append(chunk);
      try {
        callback(chunk);
      } catch (error) {
        spawnError = error as NodeJS.ErrnoException;
        cancel('output_error');
      }
    };
  child.stdout.on('data', consume(stdout, onStdout));
  child.stderr.on('data', consume(stderr, onStderr));
  child.on('error', (error) => {
    spawnError = error;
  });
  child.on('exit', () => kill('SIGKILL'));
  const done = new Promise<ProcessResult>((resolve) =>
    child.once('close', (exitCode, exitSignal) => {
      closed = true;
      clearTimeout(timer);
      unsubscribe?.();
      clearTimeout(escalation);
      clearTimeout(force);
      signal?.removeEventListener('abort', abort);
      resolve({
        exitCode,
        signal: exitSignal,
        reason,
        error: spawnError?.code || null,
        stdout: stdout.text,
        stderr: stderr.text,
        truncated: stdout.truncated || stderr.truncated,
      });
    }),
  );
  if (input !== undefined) child.stdin.end(input);
  return { child, done, cancel };
}

export async function runProcess(
  binary: string,
  args: readonly string[],
  options: ProcessOptions = {} as ProcessOptions,
): Promise<ProcessResult> {
  return spawnManaged(binary, args, { input: '', ...options }).done;
}
