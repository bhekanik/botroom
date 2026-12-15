import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createRuntime } from '../../server/runtime/compose.ts';
import { plan, apply } from '../../scripts/admin/import-grok-setup.ts';
import type { TestContext } from 'node:test';

const options = () => {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = () => {
    throw new Error('No model calls in this fixture.');
  };
  return {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-6-luna', name: 'Fixture' }],
  };
};

async function exportFolder(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-grok-export-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'main-bot', 'files'), { recursive: true });
  await mkdir(join(dir, 'helper'), { recursive: true });
  await writeFile(
    join(dir, 'main-bot', 'memory.md'),
    [
      '# What I know',
      '',
      'Intro line.',
      '',
      '## About the owner',
      '',
      'Lives in Testville. Prefers short answers.',
      '',
      '## Ongoing tasks',
      '',
      '- Compare three quotes (waiting on one).',
      'api_key: abcdefghijklmnop',
      '',
    ].join('\n'),
  );
  await writeFile(
    join(dir, 'main-bot', 'transcript.md'),
    Array.from(
      { length: 40 },
      (_, i) => `**Owner:** message ${i} ${'x'.repeat(300)}\n\n**Main Bot:** reply ${i}`,
    ).join('\n\n'),
  );
  await writeFile(
    join(dir, 'main-bot', 'files', 'answers.md'),
    '# Answers\n\nStandard answers for forms.',
  );
  await writeFile(join(dir, 'main-bot', 'files', 'cv.pdf'), Buffer.from('%PDF-1.4 fixture'));
  await writeFile(join(dir, 'main-bot', 'files', 'cv.pdf.txt'), 'Extracted CV text.');
  await writeFile(
    join(dir, 'helper', 'memory.md'),
    'I help with chores.\n\n## Routine\n\nWeekly tidy-up reminder.',
  );
  await writeFile(
    join(dir, 'inventory.json'),
    JSON.stringify({
      version: 1,
      timezone: 'Europe/London',
      bots: [
        {
          name: 'Main Bot',
          slug: 'main-bot',
          pinnedMain: true,
          shape: 'teardrop',
          colour: 'Black',
          instructions: 'Coordinate the other bots.',
          shareCandidates: ['About the owner'],
          routines: [
            { name: 'Morning brief', schedule: 'Every day at 8:30 AM', enabled: true },
            { name: 'Friday wrap', schedule: 'Every Friday at 4:00 PM', enabled: false },
            {
              name: 'Sunday audit',
              schedule: 'Every Sunday around 10:00 AM',
              enabled: true,
              botroom: [
                { spec: { type: 'daily', time: '10:00' }, guard: 'on Sundays' },
                { spec: { type: 'daily', time: '18:00' }, guard: 'on Sundays' },
              ],
            },
            {
              name: 'PR watch',
              schedule: 'When a PR opens',
              botroom: { skip: 'Event-driven; Botroom has no event triggers.' },
            },
          ],
          library: [
            { name: 'answers.md', kind: 'markdown', age: '2d', localPath: 'files/answers.md' },
            {
              name: 'cv.pdf',
              kind: 'PDF',
              age: '1w',
              localPath: 'files/cv.pdf',
              textPath: 'files/cv.pdf.txt',
              originalName: 'cv.pdf',
            },
            { name: 'photo.png', kind: 'image', age: '3w', localPath: null },
          ],
          memoryPath: 'main-bot/memory.md',
          transcriptPath: 'main-bot/transcript.md',
        },
        {
          name: 'Helper',
          slug: 'helper',
          shape: 'pumpkin',
          colour: 'Cyan',
          instructions: null,
          routines: [
            { name: 'Check', schedule: 'Every 2 hours', enabled: true },
            { name: 'Watch', schedule: 'Every 30 minutes', enabled: true },
          ],
          library: [],
          memoryPath: 'helper/memory.md',
          transcriptPath: null,
        },
      ],
    }),
  );
  return dir;
}

async function emptyWorkspace(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-grok-import-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const runtime = await createRuntime(dir, options());
  runtime.store.setTimezone('Europe/London', { actor: 'human' });
  await runtime.close();
  return dir;
}

test('import withholds a credential line, keeps every note private and every schedule paused, and a second run is a no-op', async (t) => {
  const exported = await exportFolder(t),
    dir = await emptyWorkspace(t);
  const runtime = await createRuntime(dir, options());
  t.after(() => runtime.close());
  const first = await apply(runtime, plan(exported, { timezone: 'Europe/London' }));
  assert.deepEqual(
    first.map((r) => [r.name, r.bot, r.chat]),
    [
      ['Main Bot', 'created', 'created'],
      ['Helper', 'created', 'created'],
    ],
  );
  const { store, knowledge, automation } = runtime;
  const notes = knowledge.records();
  const tasks = notes.find((n) => n.title === 'Ongoing tasks')!;
  assert.doesNotMatch(tasks.body, /abcdefghijklmnop/);
  assert.match(tasks.body, /line withheld on import/);
  assert.ok(
    notes.every((n) => n.scope === 'private'),
    'sharing stays an owner review',
  );
  const schedules = automation.list();
  assert.equal(schedules.length, 5);
  assert.ok(
    schedules.every((s) => s.enabled === 0),
    'nothing an import brings runs before the person turns it on',
  );

  const counts = () => ({
    bots: store.bots().length,
    chats: store.chats().length,
    notes: knowledge.records().length,
    schedules: automation.list().length,
  });
  const before = counts();
  await apply(runtime, plan(exported, { timezone: 'Europe/London' }));
  assert.deepEqual(counts(), before);
});
