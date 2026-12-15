import { cliArchive } from './cli-archive.ts';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { z } from 'zod';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ROOT = new URL('../../', import.meta.url);
const ARCHIVE_LIMIT = 8 * 1024 * 1024;

export type HelperArchive = { bytes: Buffer; sha256: string; wsVersion: string };

let kept: Promise<HelperArchive> | null = null;

async function build(): Promise<HelperArchive> {
  const cli = await cliArchive();
  const dir = await mkdtemp(join(tmpdir(), 'botroom-helper-'));
  try {
    await writeFile(join(dir, 'botroom-cli.tgz'), cli.bytes);
    const { stdout } = await run(
      'tar',
      ['-czf', '-', '-C', fileURLToPath(ROOT), 'workers', '-C', dir, 'botroom-cli.tgz'],
      {
        encoding: 'buffer',
        maxBuffer: ARCHIVE_LIMIT,
      },
    );
    const { dependencies } = z
      .object({ dependencies: z.object({ ws: z.string().min(1) }) })
      .parse(JSON.parse(readFileSync(new URL('package.json', ROOT), 'utf8')));
    const wsVersion = dependencies.ws;
    return {
      bytes: stdout,
      sha256: createHash('sha256').update(stdout).digest('hex'),
      wsVersion,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function helperArchive(): Promise<HelperArchive> {
  kept ??= build().catch((error) => {
    kept = null;
    throw error;
  });
  return kept;
}
