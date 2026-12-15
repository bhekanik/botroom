#!/usr/bin/env node
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { acquireCoordinatorLock } from '../../server/store/index.ts';

const NAME = /^[a-z][a-z0-9:_-]{0,120}$/;

export async function main(argv: string[]) {
  const args: {
    dataDir: string | null | undefined;
    worker: string | null | undefined;
    add: string[];
    remove: string[];
    yes: boolean;
    dryRun: boolean;
  } = { dataDir: null, worker: null, add: [], remove: [], yes: false, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--data-dir') args.dataDir = argv[++i];
    else if (argv[i] === '--worker') args.worker = argv[++i];
    else if (argv[i] === '--add')
      args.add = String(argv[++i] ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
    else if (argv[i] === '--remove')
      args.remove = String(argv[++i] ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
    else if (argv[i] === '--yes') args.yes = true;
    else if (argv[i] === '--dry-run') args.dryRun = true;
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!args.dataDir) throw new Error('Pass --data-dir explicitly; there is no default.');
  if (!args.worker) throw new Error('Pass --worker with the worker name or id.');
  if (!args.add.length && !args.remove.length)
    throw new Error('Pass --add or --remove with one or more capabilities.');
  for (const cap of [...args.add, ...args.remove])
    if (!NAME.test(cap)) throw new Error(`Not a capability name: ${cap}`);
  if (args.add.some((cap) => args.remove.includes(cap)))
    throw new Error('A capability cannot be both added and removed.');
  const directory = resolve(args.dataDir);
  const db = new DatabaseSync(resolve(directory, 'app.sqlite'));
  try {
    const row = (
      /^[0-9a-f-]{36}$/.test(args.worker)
        ? db.prepare('SELECT * FROM execution_workers WHERE id=? AND revoked=0').get(args.worker)
        : db.prepare('SELECT * FROM execution_workers WHERE name=? AND revoked=0').get(args.worker)
    ) as { id: string; name: string; capabilities: string; inventory: string } | undefined;
    if (!row) throw new Error('Worker not found or revoked.');
    const granted = JSON.parse(row.capabilities) as string[],
      offered = (JSON.parse(row.inventory) as { capabilities?: string[] }).capabilities ?? [];
    const missing = args.add.filter((cap) => !offered.includes(cap));
    if (missing.length)
      throw new Error(
        `The worker does not offer: ${missing.join(', ')}. Update the machine's worker config first.`,
      );
    const next = [...new Set([...granted, ...args.add])].filter(
      (cap) => !args.remove.includes(cap),
    );
    const added = next.filter((cap) => !granted.includes(cap)),
      removed = granted.filter((cap) => !next.includes(cap));
    if (!added.length && !removed.length) {
      console.log('Nothing to change; the worker already has exactly those grants.');
      return;
    }
    console.log(
      `${row.name} (${row.id})\n  granted: ${granted.join(', ') || 'none'}` +
        (added.length ? `\n  add:     ${added.join(', ')}` : '') +
        (removed.length ? `\n  remove:  ${removed.join(', ')}` : ''),
    );
    if (args.dryRun) {
      console.log('DRY RUN: nothing was changed.');
      return;
    }
    if (!args.yes) throw new Error('Run with --dry-run first, then --yes.');
    const lock = await acquireCoordinatorLock(resolve(directory, 'coordinator.lock'));
    try {
      db.prepare('UPDATE execution_workers SET capabilities=? WHERE id=? AND revoked=0').run(
        JSON.stringify(next),
        row.id,
      );
      const change = [
        added.length && `granted ${added.join(', ')}`,
        removed.length && `lost ${removed.join(', ')}`,
      ]
        .filter(Boolean)
        .join(' and ');
      db.prepare('INSERT INTO activity (chatId,kind,text,created) VALUES (NULL,?,?,?)').run(
        'worker',
        `Worker ${row.name} ${change} by owner repair.`,
        new Date().toISOString(),
      );
      if (added.length) console.log(`GRANTED ${added.join(', ')}.`);
      if (removed.length) console.log(`REMOVED ${removed.join(', ')}.`);
    } finally {
      await lock.release();
    }
  } finally {
    db.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`grant-worker-capabilities: ${error.message}`);
    process.exitCode = 1;
  });
}
