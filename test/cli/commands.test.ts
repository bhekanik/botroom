import { fake } from '../support/fake.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commands, words, lookup, schemaFor, fields, flag } from '../../scripts/cli/catalog.ts';
import { prepare as build, route, type Options } from '../../scripts/cli/input.ts';
import { bodyValidator } from '../../scripts/cli/validation.ts';
import { configure } from '../../scripts/cli/help.ts';
import { Command } from 'commander';
import { argumentsFor, program } from '../../scripts/cli/program.ts';
import type { Command as Operation } from '../../scripts/cli/catalog.ts';
async function prepare(c: Operation, args: string[]) {
  const cli = configure(new Command().exitOverride(), c);
  cli.parse(args, { from: 'user' });
  return build(c, cli.opts<Options>());
}
import { createHttpApp } from '../../server/http/index.ts';

test('every mounted HTTP method and path has a unique CLI command', async () => {
  const routes = new Set(
    createHttpApp(fake<Parameters<typeof createHttpApp>[0]>({}))
      .routes.filter((r) => r.path.startsWith('/api/v1/'))
      .map((r) => r.method + ' ' + r.path),
  );
  const found = new Set<string>();
  const root = program(async () => {
    throw new Error('Unexpected dispatch');
  });
  for (const c of commands.values()) {
    assert.equal(lookup(words(c.id)), c);
    for (const path of [[c.id], words(c.id).split(' ')]) {
      const route = argumentsFor([...path, '--schema'])
        .slice(0, -1)
        .reduce((parent, part) => parent.commands.find((child) => child.name() === part)!, root);
      assert.ok(route?.helpInformation().includes('--schema'), c.id);
    }
    assert.doesNotThrow(() => JSON.stringify(schemaFor(c)));
    if (c.body) assert.doesNotThrow(() => bodyValidator(c), c.id);
    const params = c.params.map((p) => p.name);
    const names = [...params, ...Object.keys(fields(c.body ?? {}))].map(flag);
    assert.equal(new Set(names).size, names.length, c.id);
    if (c.method === 'WS' || !c.path.startsWith('/api/v1/')) continue;
    const key = c.method + ' ' + c.path.replaceAll(/{(.*?)}/g, ':$1');
    assert.ok(!found.has(key), key);
    found.add(key);
    const sample = crypto.randomUUID();
    const path = route(
      c,
      (name) => {
        const schema = c.params.find((p) => p.name === name)?.schema;
        return String(schema?.enum?.[0] ?? sample);
      },
      new Headers(),
      () => crypto.randomUUID(),
    );
    assert.equal(path.split('?')[0], c.path.replaceAll(/{.*?}/g, sample));
  }
  assert.deepEqual(found, routes);
});
test('nested fields, explicit false, repeated flags and missing IDs', async () => {
  const bot = lookup('bot.create')!;
  const r = await prepare(bot, [
    '--name',
    '123',
    '--greet',
    'false',
    '--focus-options',
    '["a","b"]',
  ]);
  assert.deepEqual(JSON.parse(String(r.body)), {
    name: '123',
    greet: false,
    focusOptions: ['a', 'b'],
  });
  await assert.rejects(prepare(bot, ['--name', 'a', '--name', 'b']), /Repeated/);
  await assert.rejects(prepare(bot, ['--name', 'a', '--json', '{"name":"b"}']), /Duplicate/);
  await assert.rejects(prepare(lookup('bot.read')!, ['--bot-id', '..']), /Invalid/);
  await assert.rejects(prepare(lookup('doctor.skip')!, ['--chat-id', 'test']), /action-id/);
  assert.equal(
    (await prepare(lookup('resource.read')!, ['--resource-id', 'a:b/c?d'])).path,
    '/api/v1/resources/a%3Ab%2Fc%3Fd/content',
  );
});

test('the device ring receipt uses its own path and keeps the device timestamp numeric', async () => {
  const command = lookup('calls ring-receipt')!;
  const request = await prepare(command, [
    '--call-id',
    'call',
    '--json',
    '{"ringReceipt":"device"}',
    '--status',
    'rang',
    '--at',
    '1234',
  ]);
  assert.equal(request.path, '/api/calls/call/ring-receipt');
  assert.deepEqual(JSON.parse(String(request.body)), {
    ringReceipt: 'device',
    status: 'rang',
    at: 1234,
  });
});

test('validate nested JSON and parameters before sending a request', async () => {
  const bot = lookup('bot.create')!;
  await assert.rejects(
    prepare(bot, ['--json', '{"name":"Chef","focusOptions":[4]}', '--dry-run']),
    /focusOptions\/0/,
  );
  await assert.rejects(
    prepare(bot, ['--name', 'Chef', '--focus-options', '[""]']),
    /focusOptions\/0/,
  );
  await assert.rejects(
    prepare(bot, ['--json', '{"name":"Chef","unknown":42}']),
    /additional properties/,
  );
  await assert.rejects(prepare(lookup('events.observe')!, ['--presence', 'invalid']), /presence/);
  await assert.rejects(
    prepare(lookup('chat.submit')!, [
      '--chat-id',
      'example',
      '--text',
      'Hi',
      '--operation-id',
      'invalid',
    ]),
    /operationId/,
  );
});

test('infer upload types and preserve Botroom audio and Markdown types', async () => {
  const upload = lookup('attachment.upload')!;
  const file = (name: string) =>
    prepare(upload, ['--chat-id', 'sample', '--upload', name, '--dry-run']);
  assert.equal((await file('notes.MD')).headers.get('content-type'), 'text/plain');
  assert.equal((await file('photo.jpe')).headers.get('content-type'), 'image/jpeg');
  await assert.rejects(file('index.html'), /Expected image/);
  for (const ext of ['webm', 'mp4', 'flac']) {
    const request = await prepare(lookup('voice.transcribe')!, [
      '--x-botroom-context',
      'example',
      '--upload',
      'voice.' + ext,
      '--dry-run',
    ]);
    assert.equal(request.headers.get('content-type'), 'audio/' + ext);
  }
});
