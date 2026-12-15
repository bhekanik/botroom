import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readlinkSync, renameSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { buildCli } from './build-cli.ts';

const prefix = resolve(process.argv[2] ?? join(homedir(), '.local'));
const bin = join(prefix, 'bin', 'botroom');
let legacy: string | undefined;
try {
  const target = resolve(dirname(bin), readlinkSync(bin));
  if (target !== join(prefix, 'lib/node_modules/@botroom/cli/botroom.mjs')) {
    if (
      dirname(dirname(target)) !== join(prefix, 'lib/botroom-cli') ||
      !target.endsWith('/main.ts')
    )
      throw new Error('Another program owns ' + bin);
    legacy = bin + '.' + crypto.randomUUID();
  }
} catch (error) {
  if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
}
const dir = mkdtempSync(join(tmpdir(), 'botroom-package-'));
try {
  const archive = await buildCli(dir);
  mkdirSync(join(prefix, 'lib'), { recursive: true });
  if (legacy) renameSync(bin, legacy);
  try {
    execFileSync(
      'npm',
      [
        'install',
        '--global',
        '--prefix',
        prefix,
        archive,
        '--offline',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
      ],
      { cwd: dir },
    );
    execFileSync(bin, ['commands'], { cwd: dir });
  } catch (error) {
    if (legacy) renameSync(legacy, bin);
    throw error;
  }
  if (legacy) rmSync(legacy);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('Installed ' + bin);
