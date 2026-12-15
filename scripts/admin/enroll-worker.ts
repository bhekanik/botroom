#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { Execution } from '../../server/execution/index.ts';
import { acquireCoordinatorLock } from '../../server/store/index.ts';

const NAME = /^[a-z][a-z0-9:_-]{0,120}$/;

export async function main(argv: string[]) {
  const args: {
    dataDir: string | null | undefined;
    name: string | null | undefined;
    capabilities: string[];
    bots: string[];
    hours: number;
  } = { dataDir: null, name: null, capabilities: [], bots: ['*'], hours: 24 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--data-dir') args.dataDir = argv[++i];
    else if (argv[i] === '--name') args.name = argv[++i];
    else if (argv[i] === '--capabilities')
      args.capabilities = String(argv[++i] ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
    else if (argv[i] === '--bots')
      args.bots = String(argv[++i] ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
    else if (argv[i] === '--hours') args.hours = Number(argv[++i]);
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!args.dataDir) throw new Error('Pass --data-dir explicitly; there is no default.');
  if (!args.name) throw new Error('Pass --name for the new worker.');
  if (!args.capabilities.length)
    throw new Error('Pass --capabilities with the grants this worker should receive.');
  if (!Number.isInteger(args.hours) || args.hours < 1 || args.hours > 168)
    throw new Error('--hours must be a whole number from 1 to 168.');
  for (const cap of args.capabilities)
    if (
      !NAME.test(cap) &&
      !/^(computer|workspace|tool|auth|engine|file|approval|exec|profile|os):[A-Za-z0-9_.-]{1,120}$/.test(
        cap,
      )
    )
      throw new Error(`Not a capability name: ${cap}`);
  const directory = resolve(args.dataDir);
  const lock = await acquireCoordinatorLock(resolve(directory, 'coordinator.lock'));
  const db = new DatabaseSync(resolve(directory, 'app.sqlite'));
  try {
    const execution = new Execution(db);
    const { code } = execution.createEnrollment({
      capabilities: args.capabilities,
      botIds: args.bots,
      access: 'ask',
    });
    const expires = Date.now() + args.hours * 60 * 60_000;
    db.prepare('UPDATE execution_enrollments SET expires=? WHERE hash=?').run(
      expires,
      createHash('sha256').update(code).digest('hex'),
    );
    console.log(`Enrollment for ${args.name}:`);
    console.log(`  capabilities: ${args.capabilities.join(', ')}`);
    console.log(`  bots: ${args.bots.join(', ')}`);
    console.log(`  code: ${code}`);
    console.log(`  expires ${new Date(expires).toISOString()} (${args.hours} hours)`);
    console.log('Run: workers/agent.mjs --config <config> --enroll <code>');
  } finally {
    db.close();
    await lock.release();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`enroll-worker: ${error.message}`);
    process.exitCode = 1;
  });
}
