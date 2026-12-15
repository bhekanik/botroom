import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import { createServer as httpServer } from 'node:http';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { openApiDocument } from '../../server/http/index.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { z } from 'zod';
import type { AssistantMessage } from '@earendil-works/pi-ai';

test('installed CLI signs in, creates a bot, chats, transfers a file and signs out', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-cli-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model) => {
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: 'CLI reply' }],
      timestamp: Date.now(),
      stopReason: 'stop',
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
  const runtime = await createRuntime(dir, {
    models,
    keySecret: 'test-secret-that-is-long-enough-1234',
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
  });
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = z.object({ port: z.int() });
  const { port } = address.parse(probe.address());
  const origin = 'http://127.0.0.1:' + port;
  const access = await createAccess({
    path: join(dir, 'access.sqlite'),
    origin,
    ownerLogin: 'owner@example.test',
    localSetup: true,
    secret: 'disposable-test-secret-0123456789abcdef',
  });
  const server = createHttpServer(runtime, { access, publicOrigin: origin });
  await new Promise<void>((done) => probe.close(() => done()));
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await access.close();
    await runtime.close();
  });
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: dir,
    XDG_CONFIG_HOME: dir,
    BOTROOM_URL: origin,
    BOTROOM_TOKEN: undefined,
    BOTROOM_HEADER_FILE: undefined,
  };
  const run = (file: string, args: string[], input = '') =>
    new Promise<string>((resolve, reject) => {
      const child = execFile(file, args, { env, timeout: 30000 }, (error, out, err) =>
        error ? reject(new Error(err || error.message)) : resolve(out),
      );
      child.stdin!.end(input);
    });
  const prefix = join(dir, '.local');
  const script = await fetch(origin + '/install/cli.sh');
  assert.equal(script.status, 200);
  await run('sh', [], await script.text());
  assert.equal((await readFile(join(dir, 'botroom', 'origin'), 'utf8')).trim(), origin);
  const cli = (args: string[], input?: string) => run(join(prefix, 'bin', 'botroom'), args, input);
  const json = async (...args: string[]) => JSON.parse(await cli(args));
  assert.equal(await cli(['guide']), await readFile('server/skills/botroom/SKILL.md', 'utf8'));
  const group = await cli(['bot']);
  assert.match(group, /create /);
  assert.doesNotMatch(group, /about-you|account calls/);
  const usage = await cli(['help', 'bot', 'create']);
  assert.match(usage, /POST \/api\/v1\/bots/);
  assert.equal(await cli(['bot', 'create', '--name', 'test', '--help']), usage);
  assert.equal(await cli(['bot.create', '--name', '--help']), usage);
  assert.equal(await cli(['bot.create', '--output', '--help']), usage);
  await assert.rejects(cli(['bot', 'craete']), /unknown command/);
  await assert.rejects(cli(['bot', 'create', '--name', '--dry-run']), /Missing option value/);
  await assert.rejects(cli(['bot', 'create', '--name', '--schema']), /Missing option value/);
  await assert.rejects(
    cli(['bot', 'read', '--bot-id', 'x', '--output', 'somefile', '--data']),
    /cannot be used/,
  );

  assert.equal((await json('bot.create', '--name=-test', '--dry-run')).command, 'bot.create');
  delete env.BOTROOM_URL;
  await assert.rejects(cli(['use', 'http://example.org']), /HTTPS/);
  assert.equal((await json('use', origin)).active, origin);
  const credentials = { email: 'owner@example.test', password: 'only-a-test-password-9274' };
  const registration = await cli(
    ['account', 'register', '--name', 'Owner', '--json', '-'],
    JSON.stringify(credentials),
  );
  assert.ok(!Object.hasOwn(JSON.parse(registration), 'token'));
  await cli(['logout']);
  await assert.rejects(cli(['bot', 'list']), /401/);
  await cli(['login', '--json', '-'], JSON.stringify(credentials));
  await run(process.execPath, ['scripts/install-cli.ts', prefix]);
  assert.equal((await json('account', 'read')).user.email, credentials.email);
  const token = await json(
    'token',
    'create',
    '--name',
    'Read',
    '--scopes',
    '["read"]',
    '--days',
    '1',
    '--data',
  );
  env.BOTROOM_TOKEN = token.token;
  assert.ok((await json('state', 'read')).data.bots);
  await assert.rejects(cli(['bot', 'create', '--name', 'Forbidden']), /403/);
  delete env.BOTROOM_TOKEN;
  await cli(['token', 'revoke', '--token-id', token.id]);
  const bot = await json(
    'bot',
    'create',
    '--name',
    'Chef',
    '--instructions',
    'Plan meals.',
    '--greet',
    'false',
    '--data',
  );
  assert.ok(bot.id);
  await cli(['view-settings', 'set', '--nerd-view', 'true']);
  await cli(['about-you', 'add', '--text', 'I like pears.']);
  assert.match(JSON.stringify(await json('about-you', 'read')), /I like pears/);
  await cli([
    'user-skill',
    'create',
    '--name',
    'Cook dinner',
    '--description',
    'Plan a meal',
    '--body',
    'List the ingredients.',
  ]);
  assert.match(JSON.stringify(await json('user-skill', 'list')), /Cook dinner/);
  await cli(['schedule', 'preview', '--spec', '{"type":"interval","minutes":60}']);
  await cli(['bot', 'rename', '--bot-id', bot.id, '--name', 'Cook']);
  assert.match(JSON.stringify(await json('bot', 'read', '--bot-id', bot.id)), /Cook/);
  const { chatId } = await json('desk.open', '--bot-id', bot.id, '--data');
  assert.ok((await json('workspace', 'read', '--chat', chatId, '--data')).attention.context);
  const file = await cli(
    [
      'attachment',
      'upload',
      '--chat-id',
      chatId,
      '--upload',
      '-',
      '--name',
      'notes.txt',
      '--mime',
      'text/plain',
      '--data',
    ],
    'meal plan',
  );
  const target = join(dir, 'notes.txt');
  await cli(['resource', 'read', '--resource-id', JSON.parse(file).resourceId, '--output', target]);
  assert.equal(await readFile(target, 'utf8'), 'meal plan');
  await assert.rejects(
    cli(['resource', 'read', '--resource-id', JSON.parse(file).resourceId, '--output', target]),
    /EEXIST/,
  );
  const receipt = await json('ask', bot.id, 'Plan dinner');
  assert.equal(receipt.execution, 'succeeded');
  assert.match(
    JSON.stringify(await json('transcript', 'read', '--chat-id', chatId, '--view', 'default')),
    /CLI reply/,
  );
  await cli(['logout']);
  assert.equal((await json('account.read')).user, null);
  const current = openApiDocument();
  const newer = {
    ...current,
    paths: {
      ...current.paths,
      '/api/v1/new-thing': {
        get: {
          operationId: 'new_thing.read',
          responses: { '200': { description: 'A newer command' } },
        },
      },
    },
  };
  const transport = httpServer((req, res) => {
    if (req.url === '/api/v1/openapi.json') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(newer));
      return;
    }
    assert.equal(req.url, '/api/v1/events?presence=nearby');
    assert.equal(req.headers['last-event-id'], 'test:1');
    res.setHeader('content-type', 'text/event-stream');
    res.end('id: test:2\ndata: {}\n\n');
  });
  const sockets = new WebSocketServer({ noServer: true });
  transport.on('upgrade', (req, socket, head) => {
    assert.equal(req.url, '/api/v1/voice/realtime/ws?chatId=sample');
    assert.equal(req.headers.origin, env.BOTROOM_URL);
    sockets.handleUpgrade(req, socket, head, (ws) => {
      ws.on('message', (message, binary) => {
        if (binary) {
          ws.send(message, { binary: true });
          return;
        }
        const control = JSON.parse(message.toString());
        if (control.type === 'hello') ws.send(JSON.stringify({ rate: control.inputSampleRate }));
        if (control.type === 'commit') ws.close(1000);
      });
    });
  });
  transport.listen(0, '127.0.0.1');
  await once(transport, 'listening');
  t.after(() => {
    sockets.close();
    transport.close();
  });
  env.BOTROOM_URL = 'http://127.0.0.1:' + address.parse(transport.address()).port;
  assert.equal(
    await cli(['events', 'observe', '--presence', 'nearby', '--last-event-id', 'test:1']),
    'id: test:2\ndata: {}\n\n',
  );
  assert.equal(
    await cli(['voice', 'live', '--chat-id', 'sample', '--pcm'], 'abcd'),
    '{"rate":16000}\n{"base64":"YWJjZA=="}\n',
  );
  assert.match(await cli(['commands', 'new']), /^new-thing read .*A newer command$/m);
  transport.closeAllConnections();
  await new Promise<void>((resolve) => transport.close(() => resolve()));
  const saved = join(
    dir,
    'botroom',
    createHash('sha256').update(env.BOTROOM_URL).digest('hex') + '.contract.json',
  );
  await utimes(saved, 0, 0);
  assert.match(await cli(['new-thing', 'read', '--help']), /GET \/api\/v1\/new-thing/);
  const clash = {
    ...newer,
    paths: {
      ...newer.paths,
      '/api/v1/new-thing': {
        get: {
          ...newer.paths['/api/v1/new-thing'].get,
          parameters: [{ name: 'data', in: 'query', schema: { type: 'string' } }],
        },
      },
    },
  };
  for (const unusable of ['{"paths":{"//other.example":{}}}', JSON.stringify(clash)]) {
    await writeFile(saved, unusable);
    assert.match(await cli(['commands', 'quiet-hours']), /quiet-hours read/);
  }
});
