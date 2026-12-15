import { create } from 'tar';
import { build } from 'esbuild';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { contract, guide } from './cli/contract.ts';
import project from '../package.json' with { type: 'json' };

export async function buildCli(dir: string) {
  await build({
    entryPoints: [join(import.meta.dirname, 'cli/main.ts')],
    outfile: join(dir, 'botroom.mjs'),
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    banner: {
      js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
    },
    plugins: [
      {
        name: 'botroom-contract',
        setup(builder) {
          builder.onLoad({ filter: /[/\\]cli[/\\]contract\.ts$/ }, () => ({
            contents:
              'export const contract = ' +
              JSON.stringify(contract) +
              '; export const guide = ' +
              JSON.stringify(guide),
          }));
        },
      },
    ],
  });
  writeFileSync(join(dir, 'SKILL.md'), guide);
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      name: '@botroom/cli',
      version: project.version,
      private: true,
      engines: project.engines,
      bin: { botroom: 'botroom.mjs' },
    }),
  );
  const archive = join(dir, 'botroom.tgz');
  await create(
    { cwd: dir, file: archive, gzip: true, portable: true, noMtime: true, prefix: 'package' },
    ['package.json', 'botroom.mjs', 'SKILL.md'],
  );
  return archive;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-bundle-'));
  try {
    const archive = await buildCli(dir);
    const destination = process.argv[2];
    if (destination) {
      mkdirSync(destination, { recursive: true });
      const bin = join(destination, 'botroom');
      writeFileSync(bin, readFileSync(join(dir, 'botroom.mjs')));
      chmodSync(bin, 0o755);
      writeFileSync(join(destination, 'SKILL.md'), guide);
    } else process.stdout.write(readFileSync(archive));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
