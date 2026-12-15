import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store/store.ts';
import { NativeSkills } from '../../server/skills/native-skills.ts';

test('a skill whose body, description or file holds a credential is refused and nothing is saved', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-user-skills-'));
  const store = new Store(join(directory, 'app.sqlite')),
    skills = new NativeSkills(store);
  t.after(async () => {
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  let counter = 0;
  const base = { name: 'Ok', description: 'd', body: 'b' };
  for (const change of [
    { body: 'api_key=sk-SYNTHETICSKILLSECRET1234567890' },
    { description: 'password: hunter2hunter2' },
    { files: [{ path: 'references/k.md', text: '-----BEGIN PRIVATE KEY-----' }] },
  ])
    assert.throws(
      () => skills.user.create('owner', { ...base, actionId: `action-${++counter}`, ...change }),
      /credential/i,
      JSON.stringify(change),
    );
  assert.equal(skills.user.list('owner').skills.length, 0);
});
