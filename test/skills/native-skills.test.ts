import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store/store.ts';
import { NativeSkills } from '../../server/skills/native-skills.ts';

test('an owner’s text for a bundled skill that holds a credential is refused and changes nothing', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-u9-skills-'));
  const store = new Store(join(directory, 'app.sqlite')),
    skills = new NativeSkills(store);
  t.after(async () => {
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  const bot = store.createBot({
    name: 'Writer',
    instructions: 'Write',
    provider: 'openai',
    model: 'fixture',
  });
  const initial = skills.inspect(bot.id);
  assert.throws(() =>
    skills.change(
      {
        botId: bot.id,
        id: 'write-clearly',
        expectedRevision: initial.revision,
        expectedGlobalRevision: initial.globalRevision,
        text: 'api_key=sk-SYNTHETICU9SECRET1234567890',
      },
      'owner',
    ),
  );
  assert.equal(skills.inspect(bot.id).revision, initial.revision);
  assert.doesNotMatch(JSON.stringify(skills.inspect(bot.id)), /SYNTHETICU9SECRET/);
});
