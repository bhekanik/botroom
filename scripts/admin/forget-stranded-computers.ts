#!/usr/bin/env node
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';

type SavedComputer = {
  id: string;
  state: string;
  lease?: unknown;
  problem?: string | null;
  botId?: string | null;
  hostId?: string | null;
  providerId?: string | null;
  startedAt?: number | null;
};

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const stranded = (c: SavedComputer) =>
  c.state === 'paused' && !c.lease && c.problem === 'host_offline';

function parse(argv: string[]) {
  const args: {
    dataDir: string | null | undefined;
    computers: string[];
    yes: boolean;
    dryRun: boolean;
    waitSeconds: number;
  } = { dataDir: null, computers: [], yes: false, dryRun: false, waitSeconds: 30 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--data-dir') args.dataDir = argv[++i];
    else if (argv[i] === '--computer')
      args.computers.push(
        ...String(argv[++i] ?? '')
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean),
      );
    else if (argv[i] === '--yes') args.yes = true;
    else if (argv[i] === '--dry-run') args.dryRun = true;
    else if (argv[i] === '--wait') args.waitSeconds = Number(argv[++i]);
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!args.dataDir) throw new Error('Pass --data-dir explicitly; there is no default.');
  if (!args.computers.length) throw new Error('Pass --computer with one or more computer ids.');
  for (const id of args.computers) if (!ID.test(id)) throw new Error(`Not a computer id: ${id}`);
  if (!Number.isFinite(args.waitSeconds) || args.waitSeconds < 0)
    throw new Error('--wait takes a number of seconds.');
  return args as typeof args & { dataDir: string };
}

export async function main(argv: string[]) {
  const args = parse(argv);
  const db = new DatabaseSync(resolve(args.dataDir, 'app.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    const table = (name: string) =>
      !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
    if (!table('botroom_computers_state'))
      throw new Error('This data directory has no bot computers.');
    if (!table('botroom_computers_forget'))
      throw new Error(
        'The coordinator here does not apply forget requests yet (D-624). Release it first.',
      );
    const { computers } = JSON.parse(
      (
        db.prepare('SELECT data FROM botroom_computers_state WHERE id = 1').get() as
          | { data: string }
          | undefined
      )?.data ?? '{"computers":[]}',
    ) as { computers: SavedComputer[] };
    const named = (sql: string, id: string | null | undefined) =>
      (id ? (db.prepare(sql).get(id) as { name: string } | undefined)?.name : null) ?? 'unknown';
    const chosen = args.computers.map((id) => {
      const c = computers.find((item) => item.id === id);
      if (!c) throw new Error(`No computer ${id} in the coordinator's state.`);
      if (!stranded(c))
        throw new Error(
          `Computer ${id} is not stranded (state ${c.state}, problem ${c.problem ?? 'none'}${c.lease ? ', leased' : ''}). Only a paused computer with no lease on an offline host can be forgotten here.`,
        );
      return c;
    });
    for (const c of chosen) {
      console.log(
        `${c.id}\n  bot:      ${named('SELECT name FROM bots WHERE id=?', c.botId)} (${c.botId ?? 'none'})` +
          `\n  host:     ${named('SELECT name FROM execution_workers WHERE id=?', c.hostId)} (${c.hostId ?? 'none'})` +
          `\n  provider: ${c.providerId ?? 'none'}\n  started:  ${c.startedAt ? new Date(c.startedAt).toISOString() : 'unknown'}`,
      );
    }
    if (args.dryRun) {
      console.log('DRY RUN: nothing was changed.');
      return;
    }
    if (!args.yes) throw new Error('Run with --dry-run first, then --yes.');
    const queue =
      db.prepare(`INSERT INTO botroom_computers_forget (computerId, requestedAt, outcome, doneAt) VALUES (?, ?, NULL, NULL)
      ON CONFLICT(computerId) DO UPDATE SET requestedAt = excluded.requestedAt, outcome = NULL, doneAt = NULL`);
    for (const c of chosen) {
      queue.run(c.id, Date.now());
      db.prepare('INSERT INTO activity (chatId,kind,text,created) VALUES (NULL,?,?,?)').run(
        'computer',
        `Bot computer ${c.id} on ${named('SELECT name FROM execution_workers WHERE id=?', c.hostId)} queued to be forgotten by owner repair; its host stopped hosting.`,
        new Date().toISOString(),
      );
    }
    console.log(
      `QUEUED ${chosen.length}. Waiting up to ${args.waitSeconds} s for the coordinator.`,
    );
    const outcome = db.prepare('SELECT outcome FROM botroom_computers_forget WHERE computerId=?');
    const deadline = Date.now() + args.waitSeconds * 1000;
    let left = chosen.map((c) => c.id);
    for (;;) {
      left = left.filter((id) => {
        const row = outcome.get(id) as { outcome: string | null } | undefined;
        if (!row?.outcome) return true;
        console.log(`${id}: ${row.outcome}`);
        if (row.outcome !== 'forgotten') process.exitCode = 1;
        return false;
      });
      if (!left.length || Date.now() >= deadline) break;
      await sleep(500);
    }
    if (left.length) {
      console.log(
        `Still queued: ${left.join(', ')}. The coordinator applies them on its next reconcile; check that it runs.`,
      );
      process.exitCode = 1;
    }
  } finally {
    db.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`forget-stranded-computers: ${error.message}`);
    process.exitCode = 1;
  });
}
