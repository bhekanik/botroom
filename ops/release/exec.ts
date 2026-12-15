import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';

export interface ExecResult {
  code: number;
  out: string;
}

export interface ExecOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  user?: string;
  logFile?: string;
  timeoutMs?: number;
  input?: string;
  nice?: boolean;
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function exec(
  cmd: string,
  args: string[],
  { cwd, env, user, logFile, timeoutMs = 0, input, nice = false }: ExecOptions = {},
): Promise<ExecResult> {
  const prefix: string[] = [];
  if (nice) prefix.push('nice', '-n', '19', 'ionice', '-c3');
  if (user && user !== 'root')
    prefix.push('setpriv', `--reuid=${user}`, `--regid=${user}`, '--init-groups', '--');
  const argv = [...prefix, cmd, ...args];
  return new Promise((resolve) => {
    const child = spawn(argv[0]!, argv.slice(1), {
      cwd,
      env: env ?? process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    const take = (chunk: Buffer | string) => {
      out += chunk;
      if (logFile) appendFileSync(logFile, chunk);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const timer = timeoutMs
      ? setTimeout(() => {
          take(`\n[timed out after ${timeoutMs} ms]\n`);
          child.kill('SIGTERM');
        }, timeoutMs)
      : null;
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? 1, out });
    });
    child.on('error', (error) => {
      if (timer) clearTimeout(timer);
      resolve({ code: 127, out: `${out}\n${error.message}` });
    });
    if (input) child.stdin.end(input);
    else child.stdin.end();
  });
}
