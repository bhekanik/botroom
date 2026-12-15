import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { fake } from '../support/fake.ts';
import { ComputerFileHandoff } from '../../server/computers/computer-file-handoff.ts';
import type { TestContext } from 'node:test';

type Services = ConstructorParameters<typeof ComputerFileHandoff>[0];
type ReadRequest = Parameters<Services['cloud']['readFile']>[0];
type ComputerFile = { name: string; bytes: Buffer; hash: string };

function fixture(
  t: TestContext,
  {
    audience = new Set(['owner']),
    read,
  }: {
    audience?: Set<string>;
    read?: (input: ReadRequest) => ComputerFile | Promise<ComputerFile>;
  } = {},
) {
  const store = new Store(':memory:');
  store.db
    .exec(`CREATE TABLE artifacts (id TEXT PRIMARY KEY,jobId TEXT UNIQUE NOT NULL,name TEXT NOT NULL,bytes INTEGER NOT NULL,hash TEXT NOT NULL,data BLOB NOT NULL,created INTEGER NOT NULL);
    CREATE TABLE artifact_saves (artifactId TEXT PRIMARY KEY, botId TEXT NOT NULL, chatId TEXT NOT NULL, entryId TEXT NOT NULL, account TEXT NOT NULL, key TEXT UNIQUE NOT NULL);`);
  const bot = store.createBot({ name: 'Bot', instructions: 'x', provider: 'test', model: 'test' });
  store.addChat('chat', bot.id, 'Chat');
  const calls = { read: 0, place: 0 };
  const cloud = {
    async readFile(input: ReadRequest) {
      calls.read++;
      return read ? read(input) : { name: 'report.txt', bytes: Buffer.from('hello'), hash: 'h1' };
    },
    async placeFile(input: Parameters<Services['cloud']['placeFile']>[0]) {
      calls.place++;
      await input.assertCurrent();
      return { placed: true };
    },
  };
  const state = { audience, current: true };
  const scope = {
    chatId: 'chat',
    botId: bot.id,
    account: 'owner',
    taskId: 'task-1',
    rootRunId: 'root',
    entryId: 7,
    assertCurrent: () => {
      if (!state.current) throw new Error('Stopped.');
    },
  };
  store.markLabels = (() => {}) as unknown as Store['markLabels'];
  const handoff = new ComputerFileHandoff({
    store,
    privacy: { chatAudience: () => state.audience },
    cloud,
    attachment: async () => {
      throw new Error('unused');
    },
  });
  t.after(() => store.close());
  return { store, handoff, scope, state, calls };
}
const rows = (store: Store) =>
  (store.db.prepare('SELECT COUNT(*) AS n FROM artifacts').get() as { n: number }).n;

test('Stop or loss of the requester after the read saves nothing', async (t) => {
  const stopped = fixture(t, {
    read: async () => {
      stopped.state.current = false;
      return { name: 'a', bytes: Buffer.from('a'), hash: 'h' };
    },
  });
  await assert.rejects(stopped.handoff.save({ path: 'a', jobId: 'job' }, stopped.scope), /Stopped/);
  assert.equal(rows(stopped.store), 0);
  const left = fixture(t, {
    read: async () => {
      left.state.audience = new Set();
      return { name: 'a', bytes: Buffer.from('a'), hash: 'h' };
    },
  });
  await assert.rejects(
    left.handoff.save({ path: 'a', jobId: 'job' }, left.scope),
    /can no longer open this conversation/,
  );
  assert.equal(rows(left.store), 0);
});

test('a requester outside the conversation, or a path outside the home, is refused before the computer is read', async (t) => {
  const { handoff, scope, state, calls } = fixture(t);
  await assert.rejects(
    handoff.save({ path: '../secret', jobId: 'job' }, scope),
    /inside the bot’s computer home/,
  );
  state.audience = new Set(['someone-else']);
  await assert.rejects(
    handoff.save({ path: 'report.txt', jobId: 'job' }, scope),
    /can no longer open this conversation/,
  );
  assert.equal(calls.read, 0);
});

test('a file over 25 MiB is refused with its reason and nothing is saved', async (t) => {
  const { store, handoff, scope } = fixture(t, {
    read: async () => {
      throw Object.assign(new Error('computer_file_too_large'), {
        code: 'computer_file_too_large',
      });
    },
  });
  await assert.rejects(
    handoff.save({ path: 'report.txt', jobId: 'job' }, scope),
    /larger than 25 MiB\. Split it into smaller files\. Nothing was saved\./,
  );
  assert.equal(rows(store), 0);
});

test('a save stores the file, two identical saves at once store it once, and a replay naming another file or job is refused', async (t) => {
  const { store, handoff, scope, calls } = fixture(t);
  const save = () => handoff.save({ path: 'report.txt', jobId: 'job' }, scope);
  const results = await Promise.all([save(), save()]);
  assert.deepEqual(results.map((result) => result.replayed).sort(), [false, true]);
  assert.equal(rows(store), 1);
  const reads = calls.read;
  assert.deepEqual(await save(), { saved: true, replayed: true });
  for (const changed of [
    { path: 'other.txt', jobId: 'job' },
    { path: 'report.txt', jobId: 'other-job' },
  ])
    await assert.rejects(handoff.save(changed, scope), /handoff changed/, JSON.stringify(changed));
  assert.equal(calls.read, reads, 'a replay reads nothing from the computer');
  assert.equal(rows(store), 1);
  const racing = { ...scope, taskId: 'task-2' };
  const raced = await Promise.allSettled(
    ['one.txt', 'two.txt'].map((path) => handoff.save({ path, jobId: 'job' }, racing)),
  );
  assert.deepEqual(raced.map((result) => result.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(rows(store), 2);
});

test('a file placed on the computer is refused when the person stopped while the computer answered', async (t) => {
  const { scope, state, store } = fixture(t);
  let placed = 0;
  const cloud = fake<Services['cloud']>({
    async placeFile(input) {
      placed++;
      await input.assertCurrent();
      state.current = false;
      return { placed: true };
    },
  });
  const source = {
    row: { name: 'report.txt', hash: 'h1' },
    bytes: Buffer.from('hello'),
    assertAvailable: () => {},
  };
  const handoff = new ComputerFileHandoff({
    store,
    privacy: { chatAudience: () => state.audience },
    cloud,
    attachment: async () => source,
  });
  await assert.rejects(handoff.place({ attachmentId: 'att', jobId: 'job' }, scope), /Stopped/);
  assert.equal(placed, 1);
  await assert.rejects(handoff.place({ attachmentId: 'att', jobId: 'job' }, scope), /Stopped/);
  assert.equal(placed, 1);
});
