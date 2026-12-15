import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ComputerManager } from '../../server/computers/manager.ts';
import { fake } from '../support/fake.ts';
import type {
  CheckpointRecord,
  ComputerProvider,
  ComputerRecord,
} from '../../server/computers/index.ts';

type CliResult = { stdout: string; stderr: string; code?: number };
type HostProvider = Omit<ComputerProvider, 'inspect'> & {
  inspect(id: string): ReturnType<ComputerProvider['inspect']>;
};

const script = resolve(import.meta.dirname, '../../scripts/admin/forget-stranded-computers.mjs');
const run = promisify(execFile);
const BUILDHOST = '3b1177d2-f53a-4c48-8801-5b209801beb3',
  MACBOOK = '3c440c51-7790-4162-b9b9-3c1ffccd3ea6';
const STRANDED = '24224ed4-58a1-430b-84b6-8d85f80a52e1',
  ON_HUME = 'e7bd7376-1201-4e87-a765-18e21f33b063';
const BOT = '57021da3-e1ea-4f2a-ade5-485d192934a5';

test("a computer stranded on a host that stopped hosting is forgotten; the bot's other computer and the host are untouched", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-forget-'));
  const db = new DatabaseSync(join(dir, 'app.sqlite'));
  db.exec(
    'PRAGMA journal_mode = WAL; CREATE TABLE bots (id TEXT, name TEXT); CREATE TABLE execution_workers (id TEXT, name TEXT); CREATE TABLE activity (chatId TEXT, kind TEXT, text TEXT, created TEXT)',
  );
  db.prepare('INSERT INTO bots VALUES (?,?)').run(BOT, 'HeadBot');
  db.prepare('INSERT INTO execution_workers VALUES (?,?)').run(BUILDHOST, 'BuildHost');
  const calls: unknown[] = [];
  const provider = fake<HostProvider>({
    async list() {
      return [];
    },
    async inspect(id: string) {
      if (id.startsWith(BUILDHOST))
        throw Object.assign(new Error('computer_host_unavailable'), {
          code: 'computer_host_unavailable',
          definitive: true,
        });
      return {
        id,
        state: 'paused',
        labels: {
          botroomWorkspace: manager.data.workspaceId,
          botroomComputer: ON_HUME,
          botroomRole: 'primary',
        },
      };
    },
    async removeHome(entry) {
      calls.push(entry);
    },
  });
  const manager = new ComputerManager({ db, provider, tickMs: 0 });
  const computer = (id: string, hostId: string) =>
    fake<ComputerRecord>({
      id,
      role: 'primary',
      state: 'paused',
      providerId: `${hostId}/container`,
      botId: BOT,
      hostId,
      lease: null,
      generation: 2,
      problem: null,
    });
  manager.data.computers.push(computer(STRANDED, BUILDHOST), computer(ON_HUME, MACBOOK));
  manager.data.checkpoints.push(
    fake<CheckpointRecord>({ id: 'cp', sourceId: STRANDED, botId: BOT, state: 'committed' }),
  );
  manager.save();
  await manager.reconcile();
  assert.deepEqual(
    manager.data.computers.map((c) => c.problem),
    ['host_offline', null],
  );
  const timer = setInterval(() => {
    manager.reconcile().catch(() => {});
  }, 100);
  t.after(async () => {
    clearInterval(timer);
    await manager.close();
    db.close();
  });

  const cli = (...args: string[]): Promise<CliResult> =>
    run(process.execPath, [script, '--data-dir', dir, ...args], { encoding: 'utf8' }).catch(
      (error) => error,
    );
  const dry = await cli('--computer', STRANDED, '--dry-run');
  assert.match(dry.stdout, /bot: {6}HeadBot[\s\S]*host: {5}BuildHost[\s\S]*DRY RUN/);
  assert.equal(dry.code ?? 0, 0, dry.stderr);
  await manager.reconcile();
  assert.deepEqual(
    manager.data.computers.map((c) => c.id),
    [STRANDED, ON_HUME],
  );
  assert.deepEqual(
    manager.data.checkpoints.map((checkpoint) => checkpoint.id),
    ['cp'],
  );

  const done = await cli('--computer', STRANDED, '--yes', '--wait', '10');
  assert.equal(done.code ?? 0, 0, done.stderr);
  assert.match(done.stdout, new RegExp(`${STRANDED}: forgotten`));
  assert.deepEqual(
    manager.data.computers.map((c) => c.id),
    [ON_HUME],
  );
  assert.deepEqual(manager.data.checkpoints, []);
  assert.deepEqual([manager.data.homeDeletes, calls], [[], []]);
  assert.deepEqual(
    db
      .prepare('SELECT id, name FROM execution_workers')
      .all()
      .map((row) => ({ ...row })),
    [{ id: BUILDHOST, name: 'BuildHost' }],
  );

  db.prepare('INSERT INTO botroom_computers_forget (computerId, requestedAt) VALUES (?, ?)').run(
    ON_HUME,
    Date.now(),
  );
  await manager.reconcile();
  assert.equal(
    (
      db
        .prepare('SELECT outcome FROM botroom_computers_forget WHERE computerId=?')
        .get(ON_HUME) as { outcome: string }
    ).outcome,
    'refused_not_stranded',
  );
  assert.deepEqual(
    manager.data.computers.map((c) => c.id),
    [ON_HUME],
  );
});
