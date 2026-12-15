import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { appendFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createAccess } from '../../server/access/index.ts';
import { subscriptionAuthPath } from '../../server/models/subscriptions.ts';
import type { AssistantMessage, Api, Model } from '@earendil-works/pi-ai';
import type { Context as ChordContext } from '@earendil-works/chord/context';
import type { createRuntime as currentRuntime } from '../../server/runtime/index.ts';

type TreeRuntime = Awaited<ReturnType<typeof currentRuntime>>;
type RuntimeModule = { createRuntime: typeof currentRuntime };
type Table = { sql: string; rows: unknown[] };

const exec = promisify(execFile),
  root = fileURLToPath(new URL('../../', import.meta.url));
const baseline = process.env.BOTROOM_RS_BASE ?? '00ff3e58e369dffcf8348f37452b2036f9e59864';
const context = { abortSignal: new AbortController().signal } as unknown as ChordContext;
const checksum = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
async function archive(directory: string, ref: string, overlay = false) {
  await mkdir(directory, { recursive: true });
  const tar = `${directory}.tar`;
  await exec('git', ['archive', '--format=tar', '-o', tar, ref], { cwd: root });
  await exec('tar', ['-xf', tar, '-C', directory]);
  await rm(tar);
  if (overlay) {
    const tracked = (await exec('git', ['diff', '--name-only', 'HEAD'], { cwd: root })).stdout;
    const untracked = (
      await exec('git', ['ls-files', '--others', '--exclude-standard'], { cwd: root })
    ).stdout;
    for (const file of new Set((tracked + untracked).trim().split('\n'))) {
      if (
        !file ||
        file.startsWith('test/') ||
        file.startsWith('scripts/spikes/') ||
        !/\.(mjs|ts|json)$/.test(file)
      )
        continue;
      await mkdir(dirname(join(directory, file)), { recursive: true });
      await copyFile(join(root, file), join(directory, file));
    }
  }
  await symlink(join(root, 'node_modules'), join(directory, 'node_modules'), 'dir');
}
function options(calls: string[], onCall = () => {}) {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model: Model<Api>) => {
    calls.push(model.id);
    onCall();
    const message = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: 'Retained fixture output.' }],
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
    } satisfies AssistantMessage;
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end(message);
    });
    return stream;
  };
  return {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Synthetic' }],
    keySecret: 'synthetic-rehearsal-encryption-secret',
  } as unknown as Parameters<typeof currentRuntime>[1];
}
function database(path: string): Record<string, Table> {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const tables = db
      .prepare(
        "SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as { name: string; sql: string }[];
    return Object.fromEntries(
      tables.map(({ name, sql }) => [
        name,
        { sql, rows: db.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all() },
      ]),
    );
  } finally {
    db.close();
  }
}
async function files(directory: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  if (!existsSync(directory)) return result;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory())
      for (const [name, hash] of Object.entries(await files(path)))
        result[`${entry.name}/${name}`] = hash;
    else if (entry.isFile()) result[entry.name] = checksum(await readFile(path));
  }
  return result;
}

test(
  'API-only source artifact without a web build preserves existing state across two starts and adds exactly three empty tables',
  { timeout: 45000 },
  async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'botroom-rs-preservation-'));
    const active = new Set<TreeRuntime>();
    t.after(async () => {
      for (const runtime of active) await runtime.close();
      await rm(directory, { recursive: true, force: true });
    });
    const beforeRoot = join(directory, 'before'),
      candidate = join(directory, 'candidate'),
      data = join(directory, 'data');
    await archive(beforeRoot, baseline);
    await archive(candidate, 'HEAD', true);
    assert.equal(existsSync(join(candidate, 'web/dist')), false);
    const old = (await import(
      pathToFileURL(join(beforeRoot, 'server/runtime/compose.ts')).href
    )) as RuntimeModule;
    const calls: string[] = [],
      oldRuntime = await old.createRuntime(data, options(calls));
    active.add(oldRuntime);
    const bot = oldRuntime.createBot({ name: 'Retained bot' }),
      chat = await oldRuntime.createChat(bot.id, 'Retained chat'),
      fileId = randomUUID();
    await oldRuntime.attachments.upload({
      chatId: chat.id,
      accountId: 'owner',
      id: fileId,
      name: 'retained.txt',
      mime: 'text/plain',
      bytes: Buffer.from('Retained attachment bytes.'),
    });
    await (
      await oldRuntime.submit(chat.id, 'Retained old input.', 'retained-native-input', null, {
        source: 'owner',
        words: 'person',
        attachmentIds: [fileId],
      })
    ).wait(context);
    oldRuntime.knowledge.save(bot.id, {
      note: { title: 'Retained note', body: 'Retained canonical knowledge.' },
    });
    oldRuntime.vault.add(
      'owner',
      { name: 'fixture_secret', label: 'Fixture', allBots: true, botIds: [] },
      { value: 'not-a-real-provider-credential' },
    );
    oldRuntime.backgroundModels.set(
      'owner',
      'dream',
      { provider: 'openai', model: 'gpt-4.1' },
      { expectedRevision: 0 },
    );
    const workerId = randomUUID();
    oldRuntime.store.db
      .prepare(
        'INSERT INTO execution_workers(id,name,tokenHash,capabilities,bots) VALUES (?,?,?,?,?)',
      )
      .run(workerId, 'Fixture worker', 'fixture-token-hash', '["file:read"]', '["*"]');
    oldRuntime.store.db
      .prepare(
        'INSERT INTO execution_sessions(chatId,engine,workspaceId,workerId,nativeId,model) VALUES (?,?,?,?,?,?)',
      )
      .run(
        chat.id,
        'codex',
        'fixture-workspace',
        workerId,
        'retained-native-session',
        'retained-native-model',
      );
    await oldRuntime.close();
    active.delete(oldRuntime);
    const access = await createAccess({
      path: join(data, 'access.sqlite'),
      origin: 'http://localhost:19698',
      secret: 'synthetic-preservation-auth-secret',
      ownerLogin: 'owner@example.test',
    });
    const registration = await access.handle({
      pathname: '/api/access/register',
      method: 'POST',
      address: '127.0.0.1',
      headers: new Headers({
        host: 'localhost:19698',
        origin: 'http://localhost:19698',
        'tailscale-user-login': 'owner@example.test',
      }),
      input: { name: 'Fixture owner', password: 'fixture-preservation-password' },
    });
    assert.equal(registration.status, 200);
    await access.close();
    const authPath = subscriptionAuthPath(
      data,
      'account:fixture-preservation',
      undefined,
      'owner',
    )!;
    await mkdir(dirname(authPath), { recursive: true });
    await writeFile(authPath, '{"fixture":"not-a-real-login"}', { mode: 0o600 });
    const before = database(join(data, 'app.sqlite')),
      piBefore = database(join(data, 'pi.sqlite'));
    const retainedFiles = {
      knowledge: await files(join(data, 'knowledge')),
      attachments: await files(join(data, 'attachments')),
      subscriptions: await files(join(data, 'subscriptions')),
      access: checksum(await readFile(join(data, 'access.sqlite'))),
    };
    const current = (await import(
        pathToFileURL(join(candidate, 'server/runtime/compose.ts')).href
      )) as RuntimeModule,
      { createHttpServer } = (await import(
        pathToFileURL(join(candidate, 'server/entry/index.ts')).href
      )) as typeof import('../../server/entry/index.ts');
    const additions = [
      'chat_operation_identities',
      'chat_operation_references',
      'operation_request_dispatches',
    ];
    for (let start = 1; start <= 2; start++) {
      const runtime = await current.createRuntime(data, options(calls));
      active.add(runtime);
      const server = createHttpServer(runtime, { token: 'fixture-only-token', serveWeb: false });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      try {
        const response = await fetch(
          `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/capabilities`,
          { headers: { Authorization: 'Bearer fixture-only-token' } },
        );
        assert.equal(response.status, 200);
        assert.equal(
          ((await response.json()) as { data: { contractVersion: string } }).data.contractVersion,
          '1',
        );
      } finally {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
        await runtime.close();
        active.delete(runtime);
      }
      const after = database(join(data, 'app.sqlite'));
      assert.deepEqual(
        Object.keys(after)
          .filter((name) => !(name in before))
          .sort(),
        additions,
      );
      for (const name of Object.keys(before))
        assert.deepEqual(after[name], before[name], `${name} unchanged after start ${start}`);
      for (const name of additions) assert.deepEqual(after[name]!.rows, [], `${name} empty`);
      assert.deepEqual(database(join(data, 'pi.sqlite')), piBefore);
      assert.deepEqual(
        {
          knowledge: await files(join(data, 'knowledge')),
          attachments: await files(join(data, 'attachments')),
          subscriptions: await files(join(data, 'subscriptions')),
          access: checksum(await readFile(join(data, 'access.sqlite'))),
        },
        retainedFiles,
      );
    }
    assert.equal(calls.length, 1, 'existing completed native work was not dispatched again');
    t.diagnostic(
      `Baseline ${baseline}; two source-artifact starts without web/dist; only ${additions.join(', ')} added.`,
    );

    const uncertain = join(directory, 'uncertain');
    const source = `
    import {createModels} from ${JSON.stringify(import.meta.resolve('@earendil-works/pi-ai/models'))};
    import {openaiProvider} from ${JSON.stringify(import.meta.resolve('@earendil-works/pi-ai/providers/openai'))};
    import {appendFileSync,writeSync} from 'node:fs';
    import {randomUUID} from 'node:crypto';
    import {createRuntime} from ${JSON.stringify(pathToFileURL(join(candidate, 'server/runtime/compose.ts')).href)};
    const models=createModels(); models.setProvider(openaiProvider()); let chat;
    models.streamSimple=()=>{appendFileSync(${JSON.stringify(join(uncertain, 'effects'))},'dispatch\\n');writeSync(1,JSON.stringify({chatId:chat.id}));process.exit(0);};
    const runtime=await createRuntime(${JSON.stringify(uncertain)},{models,modelChoices:[{provider:'openai',id:'gpt-4.1',name:'Synthetic'}],computer:{status:async()=>({})}});
    const bot=runtime.createBot({name:'Compatibility fixture'});chat=await runtime.createChat(bot.id);
    const operationId=randomUUID(),requestId=randomUUID();
    await runtime.submit(chat.id,'Synthetic ambiguous input.',requestId,null,{source:'owner',words:'person',onAdmitted:native=>{
      runtime.chatOperationReferences.bind({account:'owner',operationId,chatId:chat.id,payloadHash:'a'.repeat(64),nativeRequestId:requestId,ownerKind:'run',ownerId:native.runId,createdAt:Date.now()});
    }});
  `;
    const crashed = await exec(process.execPath, ['--input-type=module', '-e', source]);
    const identity = JSON.parse(crashed.stdout) as { chatId: string },
      oldCalls: string[] = [];
    const reader = await old.createRuntime(
      uncertain,
      options(oldCalls, () => appendFileSync(join(uncertain, 'effects'), 'dispatch\n')),
    );
    active.add(reader);
    try {
      const deadline = Date.now() + 5000;
      while (reader.store.latestRun(identity.chatId)!.status === 'running') {
        assert.ok(Date.now() < deadline);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      assert.equal(
        (await readFile(join(uncertain, 'effects'), 'utf8')).trim().split('\n').length,
        2,
      );
      assert.equal(oldCalls.length, 1);
      t.diagnostic(
        'Unsupported older-reader control dispatched again after mapped crash: two markers/one native run. Activation must retain a compatible guard reader; use the existing forward-fix release rule.',
      );
    } finally {
      await reader.close();
      active.delete(reader);
    }
  },
);
