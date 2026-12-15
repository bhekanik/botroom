import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkWebReact } from './check-web-react.ts';

const changed = spawnSync('git', ['diff', '--cached', '--quiet', '--', 'web'], {
  stdio: 'inherit',
});
if (changed.error) throw changed.error;
if (changed.status === 0) process.exit(0);
if (changed.status !== 1) throw new Error('Could not read staged web changes.');

const snapshot = mkdtempSync(join(tmpdir(), 'botroom-staged-react-'));
try {
  const files = execFileSync('git', ['ls-files', '-z', '--', 'web', 'contracts', ':(top,glob)*']);
  execFileSync('git', ['checkout-index', '-z', '--stdin', `--prefix=${snapshot}/`], {
    input: files,
    stdio: ['pipe', 'inherit', 'inherit'],
  });

  if (existsSync(join(snapshot, 'web'))) {
    if (!checkWebReact(snapshot, 'the staged web tree')) process.exitCode = 1;
  }
} finally {
  rmSync(snapshot, { recursive: true, force: true });
}
