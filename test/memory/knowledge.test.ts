import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store/store.ts';
import { Knowledge } from '../../server/memory/knowledge.ts';
import { Policy } from '../../server/policy/policy.ts';
import type { TestContext } from 'node:test';
import type { SharePayload } from '../../server/memory/index.ts';
import type { PolicyCard } from '../../server/policy/index.ts';
import { type JsonValue } from '@earendil-works/pi-ai';
import { Type } from 'typebox';
import { validateToolArguments } from '@earendil-works/pi-ai/utils/validation';
import { memoryTools } from '../../server/memory/tools.ts';
import { content, fields } from '../../server/memory/knowledge-content.ts';
import { fake } from '../support/fake.ts';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-u5-'));
  const store = new Store(join(dir, 'app.sqlite'));
  const a = store.createBot({
    name: 'A',
    instructions: 'A',
    provider: 'fixture',
    model: 'fixture',
  });
  const b = store.createBot({
    name: 'B',
    instructions: 'B',
    provider: 'fixture',
    model: 'fixture',
  });
  store.addChat('123.0', a.id, 'Project');
  store.addChat('124.0', b.id, 'Other');
  const k = new Knowledge(store, join(dir, 'knowledge'));
  const policy = new Policy(store);
  k.policy = policy;
  policy.applyKnowledge = (p, r) => k.applyShare(p, r);
  t.after(() => {
    if (store.db.isOpen) store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, store, a, b, k, policy };
}
const note = (title = 'Lunar project', body = 'Launch window is December.') => ({
  title,
  body,
  type: 'project',
  tags: ['space/moon'],
});
const source = { chatId: '123.0', entryId: 17, timestamp: 1234567890000 };

test('remember advertises canonical write fields and accepts complete replacement notes', (t) => {
  const tools = memoryTools({
    Type,
    tool: (name, description, parameters) => ({ name, description, parameters }),
    deps: fake<Parameters<typeof memoryTools>[0]['deps']>({}),
  });
  const remember = tools.knowledge.find((tool) => tool.name === 'remember')!;
  assert.ok(Type.IsObject(remember.parameters));
  const schema = remember.parameters.properties.note;
  assert.ok(Type.IsObject(schema));
  const validate = (note: JsonValue) =>
    validateToolArguments(remember, {
      type: 'toolCall',
      id: 'schema-check',
      name: 'remember',
      arguments: { note },
    });
  const minimal = {
    title: 'Harbor decision',
    body: 'Use one local file until another team joins.',
  };
  for (const unsupported of ['fieldType', 'unexpected']) {
    const input = { ...minimal, [unsupported]: 'synthetic unsupported field' };
    assert.throws(() => content(input), /Unsupported knowledge fields/);
    assert.throws(() => validate(input));
  }
  assert.deepEqual(Object.keys(schema.properties).sort(), [...fields].sort());
  const { k, a } = fixture(t);
  validate(minimal);
  const saved = k.save(a.id, { note: minimal }, [source]);
  const full = {
    ...minimal,
    body: 'Keep the file. Revisit when another team joins.',
    type: 'project',
    tags: ['harbor/decision'],
    links: [{ type: 'supports', id: saved.id }],
    claim: 'commitment',
    eventTime: 'November 30, 2026',
    validFrom: '2026-11-30',
    validUntil: '2027-11-30',
    confidence: 0.8,
    sensitivity: 'ordinary',
  };
  validate(full);
  const updated = k.save(a.id, { id: saved.id, expectedRevision: saved.revision, note: full }, [
    source,
  ]);
  assert.equal(updated.revision, 2);
  for (const key of fields) assert.deepEqual(updated[key], full[key], key);
  const defaults = {
    ...minimal,
    ...Object.fromEntries(
      fields.filter((key) => !['title', 'body'].includes(key)).map((key) => [key, null]),
    ),
  };
  validate(defaults);
  assert.deepEqual(content(defaults), content(minimal));
  for (const invalid of [
    { ...minimal, type: 'unsupported' },
    { ...minimal, body: '' },
    { ...minimal, confidence: 1.1 },
    { ...minimal, tags: Array.from({ length: 17 }, () => 'tag') },
  ]) {
    assert.throws(() => content(invalid));
    assert.throws(() => validate(invalid));
  }
});

test('a private note is invisible to another bot, which cannot read, export or link to it', (t) => {
  const { k, a, b } = fixture(t);
  const n = k.save(a.id, { note: note() }, [source]);
  assert.deepEqual(k.search(b.id, 'Lunar'), []);
  assert.throws(() => k.read(b.id, n.id), /scope/);
  assert.equal(k.export(b.id).notes.length, 0);
  assert.throws(
    () => k.save(b.id, { note: { ...note('B'), links: [{ type: 'related', id: n.id }] } }),
    /scope/,
  );
});

test('sharing requires exact current human review; shared content does not expose private sources/history/links', (t) => {
  const { k, a, b, policy } = fixture(t);
  const privateNote = k.save(a.id, { note: note('Private link', 'PRIVATE LINK CONTENT') });
  let n = k.save(a.id, { note: { ...note(), links: [{ type: 'related', id: privateNote.id }] } }, [
    source,
  ]);
  n = k.save(a.id, {
    id: n.id,
    expectedRevision: 1,
    note: note('Lunar project', 'Reviewed public summary'),
  });
  const card = k.shareRequest('123.0', n.id, 2, 'share-once', Date.now() + 60000) as PolicyCard & {
    payload: SharePayload;
  };
  assert.equal(k.search(b.id, '').length, 0);
  assert.equal(card.payload.content.body, 'Reviewed public summary');
  policy.decideCard({ id: card.id, fingerprint: card.fingerprint, decision: 'allow' });
  const shared = k.read(b.id, n.id);
  assert.equal(shared.scope, 'shared');
  assert.equal(shared.body, 'Reviewed public summary');
  assert.deepEqual(shared.sources, []);
  assert.deepEqual(shared.links, []);
  assert.doesNotMatch(JSON.stringify(shared), /PRIVATE LINK CONTENT|Launch window|123\.0|history/);
  assert.equal(
    policy.decideCard({ id: card.id, fingerprint: card.fingerprint, decision: 'allow' })!.status,
    'applied',
  );
  assert.throws(
    () => policy.decideCard({ id: card.id, fingerprint: card.fingerprint, decision: 'deny' }),
    /stale/,
  );
  assert.equal(policy.outcome(card.id)!.applied, true);
});

test('revision, Stop, Deny and policy invalidation fence prepared sharing', (t) => {
  for (const fence of ['revision', 'stop', 'deny', 'invalidate']) {
    const { k, a, b, policy } = fixture(t);
    const n = k.save(a.id, { note: note() });
    const card = k.shareRequest('123.0', n.id, 1, fence, Date.now() + 60000) as PolicyCard;
    if (fence === 'revision')
      k.save(a.id, { id: n.id, expectedRevision: 1, note: note('Lunar project', 'Corrected') });
    if (fence === 'stop') policy.cancelChat('123.0');
    if (fence === 'deny')
      policy.save({
        rule: { scope: 'global', action: 'memory', decision: 'deny' },
        expectedRevision: 0,
      });
    if (fence === 'invalidate')
      policy.save({
        rule: { scope: 'global', action: 'inspect', decision: 'deny' },
        expectedRevision: 0,
      });
    assert.throws(() =>
      policy.decideCard({ id: card.id, fingerprint: card.fingerprint, decision: 'allow' }),
    );
    assert.equal(k.search(b.id).length, 0);
  }
});

test('correction revokes shared derivation and forget suppresses paraphrased known-source replay through rebuild/restart', (t) => {
  const { k, store, dir, a, b, policy } = fixture(t);
  let n = k.save(a.id, { note: note() }, [source]);
  const card = k.shareRequest('123.0', n.id, 1, 'review', Date.now() + 60000) as PolicyCard;
  policy.decideCard({ id: card.id, fingerprint: card.fingerprint, decision: 'allow' });
  n = k.save(a.id, {
    id: n.id,
    expectedRevision: 2,
    note: note('Lunar project', 'January, not December'),
  });
  assert.equal(k.search(b.id).length, 0);
  assert.match(k.read(a.id, n.id).body, /January/);
  assert.throws(
    () =>
      k.save(a.id, { note: note('Renamed paraphrase', 'The window is in the twelfth month') }, [
        source,
      ]),
    /suppressed/,
  );
  const bundle = k.export(a.id);
  k.retire(a.id, { id: n.id, expectedRevision: 3 });
  store.db.exec('DELETE FROM knowledge_index');
  k.rebuild();
  assert.deepEqual(k.search(a.id), []);
  assert.throws(() => k.restore(a.id, bundle), /tombstone/);
  const restarted = new Knowledge(store, join(dir, 'knowledge'));
  assert.throws(
    () =>
      restarted.save(a.id, { note: note('Different name', 'December is the target') }, [source]),
    /suppressed/,
  );
  assert.equal(restarted.search(a.id).length, 0);
  const canonical = readFileSync(join(dir, 'knowledge', `${n.id}.md`), 'utf8');
  assert.doesNotMatch(canonical, /January, not December|Launch window/);
});

test('a stale revision, or a save that names another bot or its own shared scope, fails without overwriting', (t) => {
  const { k, a, b } = fixture(t);
  const n = k.save(a.id, { note: note() }, [source]);
  assert.throws(() => k.save(a.id, { id: n.id, expectedRevision: 0, note: note() }), /revision/);
  for (const input of [
    { note: note('Forged bot'), botId: b.id },
    { note: { ...note('Forged scope'), scope: 'shared' } },
  ])
    assert.throws(() => k.save(a.id, input), /unsupported/i);
  assert.deepEqual(k.search(b.id), []);
  assert.deepEqual(
    k.search(a.id).map(({ id, title, body }) => ({ id, title, body })),
    [{ id: n.id, title: 'Lunar project', body: 'Launch window is December.' }],
  );
});

test('export, rebuild and restore preserve every note and its revision', (t) => {
  const { k, a, dir, store } = fixture(t);
  let n = k.save(a.id, { note: note() });
  n = k.save(a.id, {
    id: n.id,
    expectedRevision: 1,
    note: { ...note('Lunar project', 'Second revision'), tags: ['space/mars'] },
  });
  const other = k.save(a.id, { note: note('Orchard', 'Prune in March.') });
  const bundle = k.export(a.id);
  k.rebuild();
  assert.deepEqual(k.export(a.id), bundle);
  const restored = new Knowledge(store, join(dir, 'restored'));
  restored.restore(a.id, bundle);
  assert.deepEqual(restored.export(a.id), bundle);
  for (const held of [k, restored]) {
    const lunar = held.owner(a.id, n.id);
    assert.deepEqual(
      [lunar.title, lunar.body, lunar.tags, lunar.revision],
      ['Lunar project', 'Second revision', ['space/mars'], 2],
    );
    const [prior, ...older] = lunar.history.map((md) => held.decode(md));
    assert.equal(older.length, 0);
    assert.deepEqual(
      [prior!.title, prior!.body, prior!.tags, prior!.scope, prior!.revision],
      ['Lunar project', 'Launch window is December.', ['space/moon'], 'private', 1],
    );
    const orchard = held.owner(a.id, other.id);
    assert.deepEqual(
      [orchard.title, orchard.body, orchard.revision],
      ['Orchard', 'Prune in March.', 1],
    );
  }
});

test('recognizable credentials are rejected and sensitive legacy material never enters added retrieval', (t) => {
  const { k, a } = fixture(t);
  for (const body of [
    'api_key=sentinel_secret_123456',
    '-----BEGIN PRIVATE KEY-----',
    'sk-ABCDEFGHIJKLMNOPQRSTUV',
  ])
    assert.throws(() => k.save(a.id, { note: note('Secret', body) }), /credential/);
  k.save(a.id, { note: { ...note('Personal'), sensitivity: 'sensitive' } });
  assert.equal(k.search(a.id).length, 0);
});

test('a committed sharing rename recovers the exact owner outcome after SQL rollback, without replaying or minting authority', (t) => {
  const { k, a, b, policy } = fixture(t);
  const n = k.save(a.id, { note: note() });
  const card = k.shareRequest('123.0', n.id, 1, 'crash-share', Date.now() + 60000) as PolicyCard;
  k.fault = (at) => {
    if (at === 'after-rename') throw new Error('fixture crash');
  };
  assert.throws(
    () => policy.decideCard({ id: card.id, fingerprint: card.fingerprint, decision: 'allow' }),
    /fixture crash/,
  );
  k.fault = () => {};
  assert.equal(policy.outcome(card.id), null);
  k.recoverReviews();
  assert.equal(policy.outcome(card.id)!.recovered, true);
  assert.equal(k.read(b.id, n.id).revision, 2);
  k.recoverReviews();
  assert.equal(k.read(b.id, n.id).revision, 2);
  assert.equal(policy.revision, 0);
  assert.equal(policy.rules().length, 0);
});

test('shared search cannot act as an oracle for private source IDs or inaccessible link targets', (t) => {
  const { k, a, b, policy } = fixture(t);
  const privateNote = k.save(a.id, { note: note('Hidden concept', 'Private separate body') });
  const n = k.save(
    a.id,
    { note: { ...note(), links: [{ type: 'related', id: privateNote.id }] } },
    [source],
  );
  const card = k.shareRequest('123.0', n.id, 1, 'oracle', Date.now() + 60000) as PolicyCard;
  policy.decideCard({ id: card.id, fingerprint: card.fingerprint, decision: 'allow' });
  assert.equal(k.search(a.id, '123.0').length, 1);
  assert.equal(k.search(b.id, '123.0').length, 0);
  assert.equal(k.search(b.id, privateNote.id).length, 0);
  assert.deepEqual(k.read(b.id, n.id).links, []);
});

test('knowledge search ranks focused topical matches above long stopword-heavy notes on conversational queries', (t) => {
  const { k, a } = fixture(t);
  for (let i = 1; i <= 5; i++) {
    k.save(a.id, {
      note: {
        title: `Imported chat log ${i}`,
        body: `We are going to be in the city tomorrow and we need something to do that is friendly for us. Please find an option for us to do. ${'we need to be in and do something for us with our plans '.repeat(40)}`,
        type: 'fact',
        tags: ['import/log'],
      },
    });
  }
  const stay = k.save(a.id, {
    note: {
      title: 'South Africa White River stay comparison',
      body: 'Family stay in White River, Mpumalanga with Lina (age 1) at Country Lane Lodge.',
      type: 'project',
      tags: ['travel/white-river'],
    },
  });
  const results = k.search(
    a.id,
    "we're going to be in White River in Mpumalanga fromm tomorrow, we need someothing to do that's child friendly, pleaase find us an activity",
    { limit: 4 },
  );
  assert.equal(results[0]!.id, stay.id);
});
