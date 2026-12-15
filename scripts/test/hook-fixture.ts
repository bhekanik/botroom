import { execFile } from 'node:child_process';
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { TestContext } from 'node:test';

const exec = promisify(execFile);
export const root = fileURLToPath(new URL('../../', import.meta.url));

const COPIED = [
  '.husky/pre-commit',
  '.husky/pre-push',
  '.oxfmtrc.json',
  '.oxlintrc.json',
  'scripts/check-staged-react.ts',
  'scripts/check-web-react.ts',
  'web/doctor.config.json',
  'web/package.json',
  'web/tsconfig.json',
];

export async function hookFixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-hook-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const env: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
  );
  Object.assign(env, {
    HOME: join(directory, '.git/home'),
    XDG_CONFIG_HOME: join(directory, '.git/home/.config'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Alex Morgan',
    GIT_AUTHOR_EMAIL: 'bk@example.test',
    GIT_COMMITTER_NAME: 'Alex Morgan',
    GIT_COMMITTER_EMAIL: 'bk@example.test',
    HUSKY: '1',
    PATH: `${dirname(process.execPath)}:${process.env.PATH}`,
    npm_config_update_notifier: 'false',
    npm_config_offline: 'true',
    npm_config_cache: join(directory, '.git/npm-cache'),
  });
  const at = (cwd: string) => {
    const run = (command: string, args: string[]) =>
      exec(command, args, { cwd, env, timeout: 60_000, maxBuffer: 1024 * 1024 });
    const git = async (...args: string[]) => (await run('git', args)).stdout;
    const write = async (path: string, contents: string | Uint8Array) => {
      await mkdir(dirname(join(cwd, path)), { recursive: true });
      await writeFile(join(cwd, path), contents);
    };
    const read = (path: string) => readFile(join(cwd, path), 'utf8');
    return { directory: cwd, run, git, write, read };
  };
  const repo = at(directory);
  await repo.git('init', '--quiet');
  await symlink(join(root, 'node_modules'), join(directory, 'node_modules'), 'dir');
  const source = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  await repo.write(
    'package.json',
    JSON.stringify({
      private: true,
      type: source.type,
      scripts: {
        prepare: source.scripts.prepare,
        'check:staged': source.scripts['check:staged'],
        'check:staged:react': source.scripts['check:staged:react'],
        'doctor:web': source.scripts['doctor:web'],
        check: 'node -e "process.exit(1)"',
      },
      'lint-staged': source['lint-staged'],
    }),
  );
  await repo.write('.gitignore', 'node_modules\n');
  for (const path of COPIED) {
    await mkdir(dirname(join(directory, path)), { recursive: true });
    await copyFile(join(root, path), join(directory, path));
  }
  await chmod(join(directory, '.husky/pre-commit'), 0o755);
  await chmod(join(directory, '.husky/pre-push'), 0o755);
  await repo.run('npm', ['run', 'prepare']);
  await repo.git('add', '.');
  await repo.git('commit', '--quiet', '-m', 'test: initialize hook fixture');
  return { ...repo, at };
}
