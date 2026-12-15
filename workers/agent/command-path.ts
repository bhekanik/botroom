import { isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { runProcess, sanitizedEnv } from '../process.ts';

const NAME = /^[a-zA-Z0-9_.-]{1,120}$/;
const NON_SHELL = /(?:^|\/)(?:nologin|false)$/;

export async function commandPath(shell: string, name: string): Promise<string | null> {
  if (!NAME.test(name) || NON_SHELL.test(shell)) return null;
  const result = await runProcess(shell, ['-lc', `command -v ${name}`], {
    cwd: homedir(),
    env: { ...sanitizedEnv(), HOME: homedir() },
    deadline: Date.now() + 5000,
    outputLimit: 4096,
  });
  const path = result.exitCode === 0 ? result.stdout.trim().split('\n').pop() : '';
  return path && isAbsolute(path) ? path : null;
}
