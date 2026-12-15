import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, access as exists } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { homeOf } from '../../server/computers/manager.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { Access } from '../../server/access/index.ts';
import type {
  ComputerProvider,
  ComputerRecord,
  ProviderInfo,
} from '../../server/computers/index.ts';
import type { HomeDelete } from '../../server/computers/records.ts';

const PARTNER = 'account:b-account';

function models() {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model) => {
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: 'Noted: the levy receipt is due Friday.' }],
      stopReason: 'stop',
      timestamp: Date.now(),
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}

type Host = { id: string; online: boolean };
type HostInfo = ProviderInfo & { removed?: boolean };
function hostProvider(hosts: Host[]) {
  const states = new Map<string | null, HostInfo>();
  const removals: HomeDelete[] = [];
  const offline = (id: string) => !hosts.find((host) => host.id === id)?.online;
  const down = () =>
    Object.assign(new Error('computer_host_unavailable'), {
      code: 'computer_host_unavailable',
      definitive: true,
    });
  return {
    states,
    removals,
    async list() {
      return [...states.values()].filter((info) => !info.removed);
    },
    async inspect(id: string | null) {
      const info = states.get(id);
      if (info?.hostId && offline(info.hostId)) throw down();
      return info as ProviderInfo | null;
    },
    async pause(id: string | null) {
      states.get(id)!.state = 'paused';
    },
    async validate() {},
    async setTimeout() {},
    async removeHome(entry: HomeDelete) {
      if (offline(entry.hostId)) throw down();
      removals.push(entry);
      for (const info of states.values())
        if (
          info.hostId === entry.hostId &&
          (info.home === entry.home || entry.providerIds?.includes(info.id))
        )
          info.removed = true;
    },
  };
}

async function workspace(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-bot-delete-'));
  const hosts: Host[] = [
    { id: 'mac', online: true },
    { id: 'linux', online: true },
  ];
  const provider = hostProvider(hosts);
  const runtime = await createRuntime(dir, {
    models: models(),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    cloudProvider: fake<ComputerProvider>(provider as Omit<typeof provider, 'validate'>),
    cloudConfig: {
      enabled: true,
      apiKey: 'test-only-not-real',
      budgetMinutes: 600,
      allowedBots: ['*'],
    },
  });
  const access = fake<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-account']!,
      context: 'ctx',
      owner: (headers as Record<string, string>)['x-test-account'] === 'bk',
    }),
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const as = (who: string) => ({
    post: async (path: string, input: unknown) => {
      const response = await viaV1(url, path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-account': who },
        body: JSON.stringify(input),
      });
      return { status: response.status, body: await response.json() };
    },
    get: async (path: string) => {
      const response = await viaV1(url, path, { headers: { 'x-test-account': who } });
      return { status: response.status, headers: response.headers, text: await response.text() };
    },
  });
  const settle = async (predicate: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 300; i++) {
      if (await predicate()) return;
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    throw new Error('never settled');
  };
  return { dir, runtime, provider, hosts, owner: as('bk'), partner: as('b-account'), settle };
}

type Workspace = Awaited<ReturnType<typeof workspace>>;
async function bot(w: Workspace, name = 'Butler') {
  const { runtime } = w;
  const made = runtime.createBot({ name, instructions: 'Chase the council about the levy.' });
  const chat = await runtime.createChat(made.id, 'Levy');
  const sent = await w.owner.post('/api/messages', {
    chatId: chat.id,
    content: 'Chase the council about the missing levy receipt',
    requestId: randomUUID(),
  });
  assert.equal(sent.status, 202);
  await w.settle(() => runtime.store.latestRun(chat.id)?.status === 'completed');
  runtime.knowledge.save(made.id, {
    note: {
      title: 'Levy receipt',
      body: 'The council wants the receipt by Friday.',
      type: 'fact',
      tags: [],
      links: [],
    },
  });
  const fileId = randomUUID();
  runtime.store.db
    .prepare('INSERT INTO attachments VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(
      fileId,
      chat.id,
      'owner',
      'receipt.txt',
      'text/plain',
      4,
      'hash',
      '{}',
      Date.now(),
      Date.now() + 1e6,
      'ready',
    );
  await writeFile(join(runtime.attachments.directory, fileId), 'data');
  runtime.costs.record({
    account: 'owner',
    botId: made.id,
    chatId: chat.id,
    source: 'openrouter',
    kind: 'conversation',
    resource: 'openrouter/x',
    quantity: {},
    amountMicros: 5,
    pricing: 'metered',
    at: 1,
  });
  const home = homeOf(runtime.cloud.manager.data.workspaceId, made.id);
  for (const hostId of ['mac', 'linux']) {
    const id = `${hostId}/vm-${made.id.slice(0, 6)}`;
    w.provider.states.set(id, { id, state: 'paused', labels: {}, hostId, home });
    runtime.cloud.manager.data.computers.push(
      fake<ComputerRecord>({
        id: randomUUID(),
        role: 'primary',
        botId: made.id,
        providerId: id,
        state: 'paused',
        generation: 0,
        lease: null,
      }),
    );
  }
  runtime.cloud.manager.save();
  return { made, chat, fileId, home };
}

const count = (w: Workspace, sql: string, ...args: string[]) =>
  (w.runtime.store.db.prepare(sql).get(...args) as { n: number }).n;
function piRows(w: Workspace, chatId: string) {
  const db = new DatabaseSync(join(w.dir, 'pi.sqlite'), { readOnly: true });
  try {
    return db
      .prepare('SELECT COUNT(*) AS n FROM entries WHERE conversation_id = ?')
      .get(chatId) as { n: number };
  } finally {
    db.close();
  }
}

test('B1: only the owner can delete, only with the exact name, and everything the bot kept goes except its spend', async (t) => {
  const w = await workspace(t);
  const { made, chat, fileId } = await bot(w);
  const other = await bot(w, 'Keeper');
  w.runtime.privacy.share({
    subject: 'bot',
    id: made.id,
    person: PARTNER,
    shared: true,
    actor: 'owner',
    actionId: randomUUID(),
  });

  const seen = JSON.parse((await w.partner.get(`/api/v1/bots/${made.id}`)).text).data;
  assert.deepEqual([seen.owned, seen.instructions], [false, null]);
  const refused = await w.partner.post(`/api/v1/bots/${made.id}/delete`, { confirmName: 'Butler' });
  assert.equal(refused.status, 403);
  assert.equal(refused.body.error.message, 'Only this bot’s owner can delete it.');
  for (const confirmName of ['butler', 'Butler x', '']) {
    const wrong = await w.owner.post(`/api/v1/bots/${made.id}/delete`, { confirmName });
    assert.equal(wrong.status, 400, confirmName);
    assert.equal(wrong.body.error.message, 'Type the bot’s exact name to delete it.');
  }
  assert.equal(count(w, 'SELECT COUNT(*) AS n FROM bots WHERE id=?', made.id), 1);
  assert.equal(w.provider.removals.length, 0, 'a refused delete touches no host');
  assert.ok(piRows(w, chat.id).n > 0, 'the conversation is intact');
  assert.equal((await w.owner.post('/api/v1/bots/nope/delete', { confirmName: 'x' })).status, 404);

  const access = () => [
    count(w, 'SELECT COUNT(*) AS n FROM bot_owners WHERE botId=?', made.id),
    count(w, 'SELECT COUNT(*) AS n FROM bot_shares WHERE botId=?', made.id),
    count(w, 'SELECT COUNT(*) AS n FROM chat_owners WHERE chatId=?', chat.id),
  ];
  assert.deepEqual(access(), [1, 1, 1]);
  const sharing = () =>
    count(
      w,
      "SELECT COUNT(*) AS n FROM sharing_audit WHERE subject='bot' AND subjectId=?",
      made.id,
    );
  assert.equal(sharing(), 1);
  const spent = count(w, 'SELECT COUNT(*) AS n FROM cost_events WHERE botId=?', made.id);
  assert.ok(spent >= 1, 'the bot has spend to keep');
  const done = await w.owner.post(`/api/v1/bots/${made.id}/delete`, { confirmName: ' Butler ' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.data.name, 'Butler');
  assert.equal(done.body.data.chats, 1);
  assert.deepEqual(
    done.body.data.computers.hosts
      .map((h: { hostId: string; state: string }) => [h.hostId, h.state])
      .sort(),
    [
      ['linux', 'removed'],
      ['mac', 'removed'],
    ],
  );

  assert.equal(count(w, 'SELECT COUNT(*) AS n FROM bots WHERE id=?', made.id), 0);
  assert.equal(count(w, 'SELECT COUNT(*) AS n FROM chats WHERE botId=?', made.id), 0);
  assert.equal(count(w, 'SELECT COUNT(*) AS n FROM runs WHERE chatId=?', chat.id), 0);
  assert.equal(count(w, 'SELECT COUNT(*) AS n FROM attachments WHERE chatId=?', chat.id), 0);
  assert.equal(
    count(w, 'SELECT COUNT(*) AS n FROM cost_events WHERE botId=?', made.id),
    spent,
    'the money it spent stays in the ledger',
  );
  assert.equal(
    w.runtime.knowledge.records().filter((n) => n.botId === made.id).length,
    0,
    'its knowledge is gone',
  );
  assert.equal(piRows(w, chat.id).n, 0, 'its Pi conversation is gone');
  assert.deepEqual(access(), [0, 0, 0], 'its owner, share and chat owner rows are gone');
  assert.equal(sharing(), 1, 'who shared what with whom stays on record');
  await assert.rejects(exists(join(w.runtime.attachments.directory, fileId)), { code: 'ENOENT' });
  assert.equal(
    w.runtime.cloud.manager.data.computers.some((c) => c.botId === made.id),
    false,
  );

  assert.equal(w.runtime.privacy.canSeeBot(PARTNER, made.id), false);
  assert.equal(
    count(w, 'SELECT COUNT(*) AS n FROM bot_owners WHERE botId=?', other.made.id),
    1,
    'another bot keeps its owner row',
  );
  assert.equal(count(w, 'SELECT COUNT(*) AS n FROM chats WHERE botId=?', other.made.id), 1);
  assert.equal(count(w, 'SELECT COUNT(*) AS n FROM attachments WHERE chatId=?', other.chat.id), 1);
  assert.equal(w.runtime.knowledge.records().filter((n) => n.botId === other.made.id).length, 1);
  assert.ok(piRows(w, other.chat.id).n > 0);
  assert.equal(
    w.runtime.cloud.manager.data.computers.filter((c) => c.botId === other.made.id).length,
    2,
  );
});

test('B2: a host that is offline keeps its removal until it is back; each host leaves an audit row', async (t) => {
  const w = await workspace(t);
  const { made, home } = await bot(w);
  w.hosts.find((h) => h.id === 'linux')!.online = false;

  const done = await w.owner.post(`/api/v1/bots/${made.id}/delete`, { confirmName: 'Butler' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const states = Object.fromEntries(
    done.body.data.computers.hosts.map((h: { hostId: string; state: string }) => [
      h.hostId,
      h.state,
    ]),
  );
  assert.deepEqual(states, { mac: 'removed', linux: 'queued' });
  assert.equal(done.body.data.computers.queued, 1);
  assert.deepEqual(
    w.runtime.cloud.manager.data.homeDeletes.map((e) => [e.home, e.hostId]),
    [[home, 'linux']],
  );
  const rows = () =>
    w.runtime.store
      .activity()
      .filter((r) => r.kind === 'computers')
      .map((r) => r.text);
  assert.equal(rows().length, 2, 'one audit row per host');
  assert.ok(rows().some((text) => /Removed .* from mac/.test(text)));
  assert.ok(rows().some((text) => /linux is offline.*removed when it is back/.test(text)));
  assert.equal(
    w.provider.states.get(`linux/vm-${made.id.slice(0, 6)}`)!.removed,
    undefined,
    'the offline host still has it',
  );

  await w.runtime.cloud.manager.reconcile();
  assert.equal(w.runtime.cloud.manager.data.homeDeletes.length, 1);
  assert.equal(
    w.runtime.cloud.manager.data.computers.some((c) => c.orphan),
    false,
  );

  const saved = JSON.parse(
    (
      w.runtime.store.db.prepare('SELECT data FROM botroom_computers_state WHERE id = 1').get() as {
        data: string;
      }
    ).data,
  );
  assert.equal(saved.homeDeletes.length, 1);

  w.hosts.find((h) => h.id === 'linux')!.online = true;
  await w.runtime.cloud.manager.reconcile();
  assert.deepEqual(w.runtime.cloud.manager.data.homeDeletes, []);
  assert.equal(w.provider.states.get(`linux/vm-${made.id.slice(0, 6)}`)!.removed, true);
  assert.equal(rows().length, 3);
  assert.ok(
    rows().some((text) => /Removed .* from linux/.test(text)),
    'the drained host is audited when it is done',
  );
});

test('B3: the owner gets a file of the conversation and the knowledge; another account is refused', async (t) => {
  const w = await workspace(t);
  const { made } = await bot(w);
  w.runtime.privacy.share({
    subject: 'bot',
    id: made.id,
    person: PARTNER,
    shared: true,
    actor: 'owner',
    actionId: randomUUID(),
  });

  const copy = await w.owner.get(`/api/v1/bots/${made.id}/export`);
  assert.equal(copy.status, 200);
  assert.match(copy.headers.get('content-type')!, /^text\/markdown/);
  assert.match(copy.headers.get('content-disposition')!, /^attachment; filename="Butler\.md"/);
  assert.equal(copy.headers.get('cache-control'), 'no-store');
  assert.match(copy.text, /^# Butler/);
  assert.match(copy.text, /Chase the council about the levy\./, 'the responsibility');
  const asked = copy.text.indexOf('Chase the council about the missing levy receipt');
  const answered = copy.text.indexOf('Noted: the levy receipt is due Friday.');
  assert.ok(asked > 0 && answered > asked, 'the messages, in order');
  assert.match(copy.text, /\*\*You\*\* \(\d{4}-\d\d-\d\d \d\d:\d\d UTC\)/, 'with their dates');
  assert.match(copy.text, /### Levy receipt\n\nThe council wants the receipt by Friday\./);

  const refused = await w.partner.get(`/api/v1/bots/${made.id}/export`);
  assert.equal(refused.status, 403);
  assert.match(refused.text, /Only this bot’s owner/);
  assert.equal((await w.owner.get('/api/v1/bots/nope/export')).status, 404);
  assert.equal((await w.owner.get(`/api/v1/bots/${made.id}/export?x=1`)).status, 400);
  const stranger = await w.owner.post('/api/v1/bots', { name: 'Private', instructions: 'Mine.' });
  assert.equal((await w.partner.get(`/api/v1/bots/${stranger.body.data.id}/export`)).status, 404);
});

test('while a bot is being deleted it takes no new message and a second delete waits', async (t) => {
  const w = await workspace(t);
  const { made, chat } = await bot(w);
  const deleting = w.runtime.deleteBot({ botId: made.id, confirmName: 'Butler' });
  await assert.rejects(
    w.runtime.submit(chat.id, 'One more thing', randomUUID(), null, {
      source: 'owner',
      words: 'person',
    }),
    /being deleted/,
  );
  await assert.rejects(w.runtime.deleteBot({ botId: made.id, confirmName: 'Butler' }), {
    code: 'still_stopping',
  });
  assert.equal((await deleting).name, 'Butler');
  assert.equal(
    count(w, 'SELECT COUNT(*) AS n FROM runs WHERE chatId=?', chat.id),
    0,
    'the refused message left no run behind',
  );
});
