import { spawnSync } from 'node:child_process';
import { delimiter, dirname, join } from 'node:path';

function findModernBash(): string | null {
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    const candidate = join(dir, 'bash');
    const major = spawnSync(candidate, ['-c', 'echo "${BASH_VERSINFO[0]}"'], { encoding: 'utf8' });
    if (major.status === 0 && Number(major.stdout) >= 5) return candidate;
  }
  return null;
}

export const modernBash = findModernBash();

export function pathWithModernBash(path = process.env.PATH ?? ''): string {
  return modernBash ? `${dirname(modernBash)}${delimiter}${path}` : path;
}
