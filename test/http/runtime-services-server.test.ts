import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer as createNetServer } from 'node:net';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { webServingEnabled } from '../../server/http/web-mode.ts';
import { viaV1 } from '../support/surface-client.ts';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { AddressInfo } from 'node:net';

type WithResolvers = PromiseConstructor & {
  withResolvers<T>(): {
    promise: Promise<T>;
    resolve: (value: T) => void;
    reject: (reason?: unknown) => void;
  };
};

const privateDirectory = async (prefix: string) => realpath(await mkdtemp(join(tmpdir(), prefix)));
const networkGrant = process.allowedNodeEnvironmentFlags.has('--allow-net') ? ['--allow-net'] : [];

const freePort = async () => {
  const probe = createNetServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, 'close');
  return port;
};
const PORT = await freePort();
const origin = `http://127.0.0.1:${PORT}`;
async function fixture(t: TestContext, { hold }: { hold?: (finish: () => void) => void } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-rs-http-')),
    inputs: unknown[] = [];
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, input) => {
    inputs.push(input);
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: 'Headless original output.' }],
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
    const finish = () => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end(message);
    };
    queueMicrotask(() => (hold ? hold(finish) : finish()));
    return stream;
  };
  const runtime = await createRuntime(directory, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Synthetic' }],
  });
  const access = await createAccess({
    path: join(directory, 'access.sqlite'),
    origin,
    secret: 'runtime-services-disposable-fixture-secret',
    ownerLogin: 'owner@example.test',
  });
  const registration = await access.handle({
    pathname: '/api/access/register',
    method: 'POST',
    address: '127.0.0.1',
    headers: new Headers({
      host: new URL(origin).host,
      origin,
      'tailscale-user-login': 'owner@example.test',
    }),
    input: { name: 'Owner', password: 'fixture-only-password-9274' },
  });
  assert.equal(registration.status, 200, await registration.clone().text());
  const cookie = registration.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
  const server = createHttpServer(runtime, {
    access,
    publicOrigin: origin,
    serveWeb: false,
    sse: { pingMs: 20 },
  });
  server.listen(PORT, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await access.close();
    await rm(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const request = (path: string, input?: unknown, headers: Record<string, string> = {}) =>
    viaV1(base, path, {
      method: input === undefined ? 'GET' : 'POST',
      headers: {
        cookie,
        ...(input === undefined ? {} : { origin, 'Content-Type': 'application/json' }),
        ...headers,
      },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
    });
  return { runtime, access, server, directory, inputs, request, base, cookie };
}
async function until(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 5000;
  while (!(await check())) {
    assert.ok(Date.now() < deadline, 'native HTTP work settled');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test(
  'API-only uses existing BetterAuth sessions; root, SPA and static are unavailable',
  { timeout: 20000 },
  async (t) => {
    assert.equal(webServingEnabled('0'), false);
    assert.equal(webServingEnabled(undefined), true);
    assert.throws(() => webServingEnabled('false'), /0 or 1/);
    const f = await fixture(t);
    for (const path of [
      '/',
      '/settings',
      '/sign-in',
      '/b/example/c/example',
      '/manifest.webmanifest',
      '/assets/absent.js',
    ]) {
      const response = await f.request(path);
      assert.equal(response.status, 404);
      assert.match(response.headers.get('content-type')!, /application\/json/);
    }
    assert.equal((await f.request('/api/access')).status, 200);
    assert.equal((await fetch(f.base + '/api/v1/capabilities')).status, 401);
    const forgedHeaders: HeadersInit[] = [
      { Authorization: 'Bearer owner', Cookie: 'account=owner' },
      { Cookie: 'account=owner' },
    ];
    for (const headers of forgedHeaders) {
      assert.equal((await fetch(f.base + '/api/v1/capabilities', { headers })).status, 401);
    }
    assert.equal((await fetch(f.base + '/api/v1/openapi.json')).status, 401);
    const anonymous = await fetch(f.base + '/api/v1/chats/unknown/messages', {
      method: 'POST',
      headers: { origin, 'Content-Type': 'application/json' },
      body: '{"private":"UNPARSED_SENTINEL',
    });
    assert.equal(anonymous.status, 401);
    assert.equal((await anonymous.json()).error.code, 'auth_required');
    assert.equal((await f.request('/api/v1/capabilities')).status, 200);
    const bot = f.runtime.createBot({ name: 'Headless' }),
      chat = await f.runtime.createChat(bot.id),
      operationId = randomUUID();
    const response = await f.request(`/api/v1/chats/${chat.id}/messages`, {
      operationId,
      text: 'One headless input.',
    });
    assert.equal(response.status, 202, await response.clone().text());
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const accepted = await response.json();
    assert.equal(accepted.data.operationId, operationId);
    assert.equal(accepted.meta.contractVersion, '1');
    await until(
      async () =>
        (await (await f.request(`/api/v1/operations/${operationId}`)).json()).data?.execution ===
        'succeeded',
    );
    const receipt = (await (await f.request(`/api/v1/operations/${operationId}`)).json()).data;
    const state = (await (await f.request(`/api/v1/state?chat=${chat.id}`)).json()).data;
    assert.ok(
      state.view.entries.some((entry: { id: unknown }) => entry.id === receipt.result.entryId),
    );
    assert.equal(f.inputs.length, 1);
    assert.equal(
      (
        await f.request(
          `/api/v1/chats/${chat.id}/messages`,
          { operationId: randomUUID(), text: 'Denied cross-origin input.' },
          { origin: 'https://foreign.invalid' },
        )
      ).status,
      403,
    );
    assert.equal(f.inputs.length, 1);
    const invitation = await (
      await f.request('/api/access/invite', { email: 'member@example.test' })
    ).json();
    const invite = new URL(invitation.url).hash.slice('#invite='.length);
    const registration = await f.request(
      '/api/access/register',
      { name: 'Member', password: 'fixture-member-password-9274', invite },
      { cookie: '' },
    );
    assert.equal(registration.status, 200, await registration.clone().text());
    const memberCookie = registration.headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; ');
    assert.equal(
      (await f.request('/api/v1/capabilities', undefined, { cookie: memberCookie })).status,
      200,
    );
    assert.equal(
      (await f.request(`/api/v1/operations/${operationId}`, undefined, { cookie: memberCookie }))
        .status,
      404,
    );
    assert.equal(
      (
        await f.request(
          `/api/v1/chats/${chat.id}/messages`,
          { operationId, text: 'Foreign request.' },
          { cookie: memberCookie },
        )
      ).status,
      403,
    );
    const memberState = await (
      await f.request('/api/v1/state', undefined, { cookie: memberCookie })
    ).json();
    assert.deepEqual(memberState.data.bots, []);
    assert.deepEqual(memberState.data.chats, []);
    assert.equal(f.inputs.length, 1, 'controlled second-account refusals cause no provider work');
    await f.request('/api/auth/sign-out', {});
    assert.equal((await f.request(`/api/v1/operations/${operationId}`)).status, 401);
  },
);

test(
  'v1 state never lists a bot whose sharing ends while its attention is read',
  { timeout: 20000 },
  async (t) => {
    const f = await fixture(t),
      bot = f.runtime.createBot({ name: 'Shared' });
    const invitation = await (
      await f.request('/api/access/invite', { email: 'member@example.test' })
    ).json();
    const registration = await f.request(
      '/api/access/register',
      {
        name: 'Member',
        password: 'fixture-member-password-9274',
        invite: new URL(invitation.url).hash.slice('#invite='.length),
      },
      { cookie: '' },
    );
    const memberCookie = registration.headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; ');
    const member = (
      await (await f.request('/api/state', undefined, { cookie: memberCookie })).json()
    ).people.find((person: { you: boolean }) => person.you).key;
    const share = (shared: boolean) =>
      f.runtime.privacy.share({
        subject: 'bot',
        id: bot.id,
        person: member,
        shared,
        actor: 'owner',
        actionId: randomUUID(),
      });
    share(true);
    const read = async () =>
      (
        await (await f.request('/api/v1/state', undefined, { cookie: memberCookie })).json()
      ).data.bots.map((row: { id: string }) => row.id);
    assert.deepEqual(await read(), [bot.id]);
    const snapshot = f.runtime.attention.snapshot.bind(f.runtime.attention);
    f.runtime.attention.snapshot = async (...args) => {
      share(false);
      return snapshot(...args);
    };
    assert.deepEqual(await read(), []);
  },
);

test(
  'filesystem-isolated authenticated client loses its accepted response and recovers one original output shared with web state',
  { timeout: 20000 },
  async (t) => {
    let finish: (() => void) | undefined;
    const f = await fixture(t, {
      hold: (done) => {
        finish = done;
      },
    });
    const bot = f.runtime.createBot({ name: 'Remote fixture' }),
      chat = await f.runtime.createChat(bot.id);
    const clientDirectory = await privateDirectory('botroom-rs-client-');
    t.after(() => rm(clientDirectory, { recursive: true, force: true }));
    const reached = (Promise as WithResolvers).withResolvers<void>(),
      release = (Promise as WithResolvers).withResolvers<void>();
    const read = f.runtime.inputEvidence.bind(f.runtime);
    let first = true;
    f.runtime.inputEvidence = async (...args) => {
      if (first) {
        first = false;
        reached.resolve();
        await release.promise;
      }
      return read(...args);
    };
    t.after(() => release.resolve());
    const source = `
    import {readFile,writeFile} from 'node:fs/promises';
    import {randomUUID} from 'node:crypto';
    try { await readFile(process.env.FORBIDDEN_FILE); throw new Error('Client read server state'); }
    catch(error) { if(error.code!=='ERR_ACCESS_DENIED')throw error; }
    const base=process.env.BASE, chat=process.env.CHAT;
    const headers={Cookie:process.env.FIXTURE_COOKIE,Origin:process.env.ORIGIN,'Content-Type':'application/json'};
    const recovering=process.env.RECOVER==='1';
    const input=recovering?JSON.parse(await readFile('operation.json','utf8')):{operationId:randomUUID(),text:'Independent network-only input.'};
    if(!recovering)await writeFile('operation.json',JSON.stringify(input));
    const send=async()=>{const response=await fetch(base+'/api/v1/chats/'+chat+'/messages',{method:'POST',headers,body:JSON.stringify(input)});if(response.status!==202)throw new Error('Submission status '+response.status);return response.json();};
    if(!recovering) { await send(); }
    else {
      const response=await fetch(base+'/api/v1/operations/'+input.operationId,{headers});
      if(!response.ok)throw new Error('Recovery status '+response.status);
      const receipt=(await response.json()).data, duplicate=(await send()).data;
      if(JSON.stringify(receipt.native)!==JSON.stringify(duplicate.native))throw new Error('Duplicate native identity');
      console.log(JSON.stringify(receipt));
    }
  `;
    const launch = (recover: boolean) =>
      spawn(
        process.execPath,
        [
          '--permission',
          `--allow-fs-read=${clientDirectory}`,
          `--allow-fs-write=${clientDirectory}`,
          ...networkGrant,
          '--input-type=module',
          '-e',
          source,
        ],
        {
          cwd: clientDirectory,
          env: {
            PATH: process.env.PATH,
            HOME: clientDirectory,
            TMPDIR: clientDirectory,
            BASE: f.base,
            CHAT: chat.id,
            ORIGIN: origin,
            FIXTURE_COOKIE: f.cookie,
            FORBIDDEN_FILE: join(f.directory, 'app.sqlite'),
            RECOVER: recover ? '1' : '0',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
    const client = launch(false);
    let stderr = '';
    client.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    t.after(() => {
      if (client.exitCode === null && client.signalCode === null) client.kill('SIGTERM');
    });
    await Promise.race([
      reached.promise,
      once(client, 'exit').then(() => {
        throw new Error(`Client exited before acceptance: ${stderr}`);
      }),
    ]);
    await until(() => typeof finish === 'function');
    const exit = once(client, 'exit');
    client.kill('SIGTERM');
    await exit;
    assert.equal(
      f.runtime.store.latestRun(chat.id)!.status,
      'running',
      'client loss does not Stop accepted work',
    );
    finish!();
    release.resolve();
    await until(() => f.runtime.store.latestRun(chat.id)!.status === 'completed');
    const recovered = launch(true);
    let stdout = '',
      recoveredError = '';
    recovered.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    recovered.stderr.on('data', (chunk) => {
      recoveredError += chunk;
    });
    const [code] = await once(recovered, 'exit');
    assert.equal(code, 0, recoveredError);
    const receipt = JSON.parse(stdout);
    assert.equal(receipt.execution, 'succeeded');
    assert.match(JSON.stringify(receipt.output), /Headless original output/);
    assert.equal(f.inputs.length, 1);
    const webState = await f.request(`/api/state?chat=${chat.id}`);
    assert.equal(webState.status, 200, await webState.clone().text());
    assert.ok(
      (await webState.json()).view.entries.some(
        (entry: { id: unknown }) => entry.id === receipt.result.entryId,
      ),
    );
  },
);
