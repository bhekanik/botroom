import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';

async function setup(t: test.TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-people-'));
  const origin = 'http://localhost:4340';
  const password = 'only-a-test-password-7741';
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    keySecret: 'disposable-test-secret-0123456789abcdef',
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
  });
  const access = await createAccess({
    path: join(dir, 'access.sqlite'),
    origin,
    secret: 'disposable-test-secret-0123456789abcdef',
    ownerLogin: 'owner@example.test',
  });
  const server = createHttpServer(runtime, { access, publicOrigin: origin });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await access.close();
    await rm(dir, { recursive: true, force: true });
  });

  const cookiesOf = (res: Response) =>
    res.headers
      .getSetCookie()
      .map((v) => v.split(';')[0])
      .join('; ');
  const ownerCookie = cookiesOf(
    await fetch(url + '/api/access/register', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin,
        'tailscale-user-login': 'owner@example.test',
      },
      body: JSON.stringify({ name: 'BK', email: 'owner@example.test', password }),
    }),
  );
  const req = async (
    path: string,
    { json, cookie = ownerCookie }: { json?: unknown; cookie?: string } = {},
  ) => {
    const res = await fetch(url + path, {
      method: json === undefined ? 'GET' : 'POST',
      headers: {
        ...(json === undefined ? {} : { 'content-type': 'application/json', origin }),
        ...(cookie ? { cookie } : {}),
      },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { runtime, req, ownerCookie, url, origin, password, cookiesOf };
}

test('PeopleStore resolves aliases, splits conflicting relationships, preserves renamed aliases, merges, and isolates accounts', async (t) => {
  const { runtime } = await setup(t);
  const people = runtime.peopleGraph;

  const first = people.upsert('owner', {
    displayName: 'Thandi',
    relationship: 'sister',
    aliases: ['Thands'],
    notes: 'Moving to Leeds in March',
    origin: 'user',
  });
  assert.equal(first.created, true);
  assert.equal(first.person.displayName, 'Thandi');
  assert.deepEqual(first.person.aliases, ['Thands']);
  assert.equal(first.person.mentionCount, 1);

  const byAlias = people.upsert('owner', {
    displayName: 'Thands',
    notes: 'Married to Sipho',
    origin: 'bot',
  });
  assert.equal(byAlias.created, false);
  assert.equal(byAlias.person.id, first.person.id);
  assert.equal(byAlias.person.mentionCount, 2);
  assert.match(byAlias.person.notes, /Moving to Leeds/);
  assert.match(byAlias.person.notes, /Married to Sipho/);

  const samBrother = people.upsert('owner', {
    displayName: 'Sam',
    relationship: 'brother',
    notes: 'Lives in Manchester',
  });
  const samWork = people.upsert('owner', {
    displayName: 'Sam',
    relationship: 'colleague',
    notes: 'Product designer on Core',
  });
  assert.equal(samBrother.created, true);
  assert.equal(samWork.created, true);
  assert.notEqual(samBrother.person.id, samWork.person.id);

  const renamed = people.upsert('owner', {
    id: first.person.id,
    displayName: 'Thandiwe',
  });
  assert.equal(renamed.created, false);
  assert.equal(renamed.person.displayName, 'Thandiwe');
  assert.ok(renamed.person.aliases.includes('Thandi'));
  assert.ok(renamed.person.aliases.includes('Thands'));

  const lookupByOldName = people.lookup('owner', 'Thandi');
  assert.equal(lookupByOldName[0]?.id, first.person.id);

  const lookupByRelationship = people.lookup('owner', 'sister');
  assert.equal(lookupByRelationship[0]?.id, first.person.id);

  const dup = people.upsert('owner', {
    displayName: 'Tandy',
    notes: 'Called about weekend plans',
    origin: 'meeting',
  });
  assert.equal(dup.created, true);
  const merged = people.merge('owner', dup.person.id, first.person.id);
  assert.equal(merged.id, first.person.id);
  assert.ok(merged.aliases.includes('Tandy'));
  assert.equal(merged.mentionCount, 3);
  assert.equal(people.get('owner', dup.person.id), null);

  const other = people.upsert('account:other', {
    displayName: 'Thandi',
    relationship: 'friend',
  });
  assert.equal(people.list('account:other').length, 1);
  assert.throws(() => people.merge('account:other', other.person.id, first.person.id));
  assert.throws(() => people.remove('account:other', first.person.id));

  assert.throws(() =>
    people.upsert('owner', {
      displayName: 'Secret',
      notes: 'sk-1234567890abcdef1234567890abcdef',
    }),
  );

  const block = people.promptBlock('owner');
  assert.ok(block);
  assert.match(block, /Thandiwe \(sister/);
  assert.equal(people.promptBlock('account:empty'), null);

  const removed = people.remove('owner', samWork.person.id);
  assert.deepEqual(removed, { id: samWork.person.id, deleted: true });
  assert.equal(people.get('owner', samWork.person.id), null);
});

test('HTTP /api/v1/people supports list, upsert, search, merge, delete, and account isolation', async (t) => {
  const { req, url, origin, password, cookiesOf } = await setup(t);

  const createRes = await req('/api/v1/people', {
    json: {
      displayName: 'Priya',
      relationship: 'manager',
      aliases: ['my boss'],
      notes: 'Runs weekly 1:1 on Tuesdays',
    },
  });
  assert.equal(createRes.status, 201);
  const created = createRes.body as {
    data: { person: { id: string; displayName: string }; created: boolean };
  };
  assert.equal(created.data.created, true);
  assert.equal(created.data.person.displayName, 'Priya');

  const createRes2 = await req('/api/v1/people', {
    json: {
      displayName: 'Priya K',
      notes: 'Prefers async Slack updates',
    },
  });
  assert.equal(createRes2.status, 201);
  const created2 = createRes2.body as { data: { person: { id: string } } };

  const searchRes = await req('/api/v1/people?q=boss');
  assert.equal(searchRes.status, 200);
  const searched = searchRes.body as { data: { people: { id: string }[] } };
  assert.equal(searched.data.people.length, 1);
  assert.equal(searched.data.people[0]?.id, created.data.person.id);

  const invite = (await req('/api/access/invite', { json: { email: 'other@example.test' } }))
    .body as { url: string };
  const otherCookie = cookiesOf(
    await fetch(url + '/api/access/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({
        name: 'Guest',
        email: 'other@example.test',
        password,
        invite: new URL(invite.url).hash.slice(8),
      }),
    }),
  );
  const otherList = await req('/api/v1/people', { cookie: otherCookie });
  assert.equal(otherList.status, 200);
  assert.equal((otherList.body as { data: { people: unknown[] } }).data.people.length, 0);

  const otherDelete = await req(`/api/v1/people/${created.data.person.id}/delete`, {
    json: {},
    cookie: otherCookie,
  });
  assert.equal(otherDelete.status, 404);

  const mergeRes = await req(`/api/v1/people/${created2.data.person.id}/merge`, {
    json: { targetId: created.data.person.id },
  });
  assert.equal(mergeRes.status, 200);
  const merged = mergeRes.body as { data: { person: { aliases: string[]; notes: string } } };
  assert.ok(merged.data.person.aliases.includes('Priya K'));
  assert.match(merged.data.person.notes, /Slack updates/);

  const deleteRes = await req(`/api/v1/people/${created.data.person.id}/delete`, { json: {} });
  assert.equal(deleteRes.status, 200);

  const listAfter = await req('/api/v1/people');
  assert.equal(listAfter.status, 200);
  assert.equal((listAfter.body as { data: { people: unknown[] } }).data.people.length, 0);
});

test('People refuses overflow before changing either record and rolls back a failed delete', async (t) => {
  const { runtime } = await setup(t);
  const people = runtime.peopleGraph;
  const add = (displayName: string, notes = '', aliases: string[] = []) =>
    people.upsert('owner', { displayName, notes, aliases }).person;
  const target = add('First', 'a'.repeat(1000));
  const source = add('Second', 'b'.repeat(1000));
  const full = add(
    'Full',
    '',
    Array.from({ length: 20 }, (_, i) => `Alias ${i}`),
  );
  const long = add('L'.repeat(61));
  const original = people.list('owner');
  assert.throws(() => people.merge('owner', source.id, target.id), /Shorten the notes/);
  assert.throws(() => people.merge('owner', source.id, full.id), /20 aliases/);
  assert.throws(() => people.merge('owner', long.id, target.id), /60 characters/);
  assert.throws(
    () => people.upsert('owner', { id: full.id, displayName: 'New name' }),
    /20 aliases/,
  );
  assert.throws(
    () => people.upsert('owner', { id: long.id, displayName: 'Short' }),
    /60 characters/,
  );
  assert.throws(() => add('Alias 0', '', ['More']), /20 aliases/);
  assert.throws(() => add('First', source.notes), /Shorten the notes/);
  assert.deepEqual(people.list('owner'), original);

  people.db.exec(
    "CREATE TEMP TRIGGER fail_delete BEFORE DELETE ON people BEGIN SELECT RAISE(ABORT, 'test delete failed'); END",
  );
  assert.throws(() => people.merge('owner', full.id, target.id), /20 aliases/);
  const small = add('Sam');
  assert.throws(() => people.merge('owner', small.id, target.id), /test delete failed/);
  assert.deepEqual(people.get('owner', target.id), target);
  assert.deepEqual(people.get('owner', small.id), small);
  assert.equal(people.db.isTransaction, false);
});

test('People checks the combined limits after removing duplicates and preserves explicit edits', async (t) => {
  const { runtime } = await setup(t);
  const people = runtime.peopleGraph;
  const aliases = Array.from({ length: 19 }, (_, i) => `Alias ${i}`);
  const target = people.upsert('owner', {
    displayName: 'Kai',
    relationship: 'Friend',
    aliases,
    notes: 'a'.repeat(999),
  }).person;
  const source = people.upsert('owner', {
    displayName: 'K'.repeat(60),
    aliases: ['ALIAS 0', 'Kai'],
    relationship: 'Colleague',
    notes: 'b'.repeat(1000),
  }).person;
  const merged = people.merge('owner', source.id, target.id);
  assert.equal(merged.notes, `${target.notes}\n${source.notes}`);
  assert.deepEqual(merged.aliases, [...aliases, source.displayName]);
  assert.equal(merged.relationship, 'Friend');
  assert.equal(people.get('owner', source.id), null);

  const duplicate = people.upsert('owner', {
    displayName: 'Alias 1',
    aliases: ['alias 0'],
    notes: source.notes,
  }).person;
  assert.equal(duplicate.notes, merged.notes);
  assert.deepEqual(duplicate.aliases, merged.aliases);
  assert.equal(
    people.upsert('owner', { displayName: 'Kai', notes: '' }).person.notes,
    merged.notes,
  );
  const edited = people.upsert('owner', {
    id: merged.id,
    displayName: 'Alias 1',
    notes: '',
  }).person;
  assert.equal(edited.notes, '');
  assert.ok(edited.aliases.includes('Kai'));
  assert.equal(edited.aliases.length, 20);
  assert.equal(people.upsert('owner', { displayName: 'Kai', notes: 'One' }).person.notes, 'One');
  assert.equal(
    people.upsert('owner', { displayName: 'Kai', notes: 'Two' }).person.notes,
    'One\nTwo',
  );
});

test('People explains the field to correct and never exposes a database error', async (t) => {
  const { req, runtime } = await setup(t);
  for (const [fields, reason] of [
    [{ displayName: 'a'.repeat(81) }, /name.*80/],
    [{ relationship: 'a'.repeat(81) }, /relationship.*80/],
    [{ aliases: ['a'.repeat(61)] }, /60 characters per alias/],
    [{ aliases: Array(21).fill('Nick') }, /20 aliases/],
    [{ notes: 'a'.repeat(2001) }, /notes.*2000/],
  ] as const) {
    const refused = await req('/api/v1/people', { json: { displayName: 'Ada', ...fields } });
    assert.equal(refused.status, 400);
    assert.match((refused.body as { error: { message: string } }).error.message, reason);
  }
  const create = async (name: string, notes: string) => {
    const res = await req('/api/v1/people', { json: { displayName: name, notes } });
    assert.equal(res.status, 201);
    return (res.body as { data: { person: { id: string } } }).data.person.id;
  };
  const first = await create('Ada', 'a'.repeat(1100));
  const second = await create('Other', 'b'.repeat(1100));
  const merge = await req(`/api/v1/people/${first}/merge`, { json: { targetId: second } });
  assert.equal(merge.status, 400);
  assert.match((merge.body as { error: { message: string } }).error.message, /Shorten the notes/);
  runtime.peopleGraph.db.exec(
    "CREATE TEMP TRIGGER bad_write BEFORE INSERT ON people BEGIN SELECT RAISE(ABORT, 'private detail'); END",
  );
  const failure = await req('/api/v1/people', { json: { displayName: 'Sam' } });
  assert.equal(failure.status, 500);
  assert.doesNotMatch(JSON.stringify(failure.body), /private detail/);
});
