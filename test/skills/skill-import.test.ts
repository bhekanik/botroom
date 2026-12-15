import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store/store.ts';
import { NativeSkills } from '../../server/skills/native-skills.ts';
import { makeZip, SKILL_MD, PNG } from '../support/zip-fixture.ts';
import type { TestContext } from 'node:test';

const A = 'owner';
let counter = 0;
const id = () => `action-${String(++counter).padStart(6, '0')}`;

const standard = (prefix = '') =>
  makeZip([
    { name: `${prefix}SKILL.md`, data: SKILL_MD, deflate: true },
    {
      name: `${prefix}references/forms.md`,
      data: '# Forms\n' + 'Fill the form.\n'.repeat(4000),
      deflate: true,
    },
    { name: `${prefix}scripts/fill.py`, data: 'print("never run")\n' },
    { name: `${prefix}assets/logo.png`, data: PNG },
    { name: `${prefix}templates/report.html`, data: '<p>report</p>' },
    { name: `${prefix}notes.md`, data: 'Plain notes.' },
  ]);

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-skill-import-'));
  const store = new Store(join(directory, 'app.sqlite')),
    skills = new NativeSkills(store);
  t.after(async () => {
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  return {
    store,
    user: skills.user,
    async save(zip = standard(), account = A) {
      const preview = await skills.user.stageImport(account, zip);
      return skills.user.create(account, {
        actionId: id(),
        importId: preview.importId,
        name: preview.name,
        description: preview.description,
        body: preview.body,
        source: 'imported',
      });
    },
  };
}

test('credentials: a file holding one is skipped and listed; SKILL.md holding one refuses the import', async (t) => {
  const f = await fixture(t);
  const preview = await f.user.stageImport(
    A,
    makeZip([
      { name: 'SKILL.md', data: SKILL_MD },
      { name: 'references/keys.md', data: 'api_key = sk-abcdefghijklmnopqrstuvwx' },
      { name: 'references/ok.md', data: 'fine' },
    ]),
  );
  assert.deepEqual(
    preview.files.map((x) => x.path),
    ['references/ok.md'],
  );
  assert.deepEqual(preview.skipped, [
    { path: 'references/keys.md', reason: 'Looks like it holds a credential.' },
  ]);
  await assert.rejects(
    f.user.stageImport(
      A,
      makeZip([{ name: 'SKILL.md', data: SKILL_MD + '\npassword: hunter22222\n' }]),
    ),
    /credentials/,
  );
});

test('edits and version restores keep the imported files; inline files cannot shadow them', async (t) => {
  const f = await fixture(t);
  const saved = await f.save();
  const edited = f.user.update(A, {
    id: saved.id,
    expectedRevision: 1,
    actionId: id(),
    body: 'New body',
  });
  assert.equal(edited.version, 2);
  assert.equal(edited.bundle.files, 5);
  assert.deepEqual(edited.metadata, { license: 'MIT', 'allowed-tools': 'Bash(python:*)' });
  assert.throws(
    () =>
      f.user.update(A, {
        id: saved.id,
        expectedRevision: 2,
        actionId: id(),
        files: [{ path: 'notes.md', text: 'shadow' }],
      }),
    /already one of the skill’s imported files/,
  );
  const restored = f.user.update(A, {
    id: saved.id,
    expectedRevision: 2,
    actionId: id(),
    restoreVersion: 1,
  });
  assert.equal(restored.version, 3);
  assert.equal(restored.bundle.files, 5);
});

const newer = () =>
  makeZip([
    { name: 'SKILL.md', data: SKILL_MD.replace('# PDF tools', '# PDF tools v2') },
    { name: 'references/changed.md', data: 'Only in v2.' },
    { name: 'references/forms.md', data: 'Forms rewritten in v2.' },
  ]);
const V1_FILES = [
  'assets/logo.png',
  'notes.md',
  'references/forms.md',
  'scripts/fill.py',
  'templates/report.html',
];

test('updating from a newer import writes v2 with only the new files and leaves v1 untouched', async (t) => {
  const f = await fixture(t);
  const saved = await f.save();
  const preview = await f.user.stageImport(A, newer());
  const updated = f.user.update(A, {
    id: saved.id,
    expectedRevision: saved.revision,
    actionId: id(),
    importId: preview.importId,
  });
  assert.equal(updated.version, 2);
  assert.equal(updated.source, 'imported');
  assert.match(updated.body, /PDF tools v2/);
  const paths = (n: number) => f.user.payload(saved.id, n).files.map((file) => file.path);
  assert.deepEqual(paths(2), ['references/changed.md', 'references/forms.md']);
  assert.deepEqual(paths(1), V1_FILES);
  const forms = async (n: number) =>
    (await f.user.readFile(saved.id, n, 'references/forms.md')).text;
  assert.equal(await forms(2), 'Forms rewritten in v2.');
  assert.match(await forms(1), /^# Forms\nFill the form\./);
  await assert.rejects(f.user.readFile(saved.id, 2, 'notes.md'), /No such file/);
  assert.equal((await f.user.readFile(saved.id, 1, 'notes.md')).text, 'Plain notes.');
  assert.deepEqual({ ...updated.metadata }, { license: 'MIT', 'allowed-tools': 'Bash(python:*)' });
  assert.match(f.user.read(A, saved.id, 1).body, /# PDF tools\n/);
  assert.equal(
    f.store.db.prepare('SELECT COUNT(*) AS n FROM user_skill_imports').get()!.n,
    0,
    'the import is consumed',
  );
});
