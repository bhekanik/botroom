import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { brokenLinkProblems, docsTruthProblems } from '../../scripts/check-docs-truth.ts';

test('docs truth check catches retired routes with boundary matching, stale symbols, broken paths and indented Current code blocks', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-docs-truth-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files: Record<string, string> = {
    'docs/runtime-services/operation-catalog.json': JSON.stringify({
      rows: [
        { path: '/api/vault', status: 'retired' },
        { path: '/api/pages', status: 'retired' },
        { path: '/api/state', status: 'retired' },
        { path: '/api/pages/open', status: 'platform' },
        { path: '/api/v1/vault', status: 'v1' },
      ],
    }),
    'server/policy/policy.ts': 'export const ok = true;\n',
    'docs/http-api.md': [
      'Use `GET /api/v1/vault` for secrets.',
      'Open pages through `GET /api/pages/open?page=1`.',
      'The retired `/api/vault` route returns 404.',
      'Call `GET /api/vault` to list secrets.',
      'Old clients call `GET /api/state` on boot.',
      'See `server/policy/policy.ts` and `server/policy/missing.ts`.',
      'Routes map through `OWNER_EFFECTS`.',
    ].join('\n'),
    'docs/blueprint/companion.html': '<html></html>\n',
    'docs/blueprint/01-architecture.md': '  > Current code: indented restatement.\n',
  };
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await writeFile(join(dir, file), text);
  }
  const problems = docsTruthProblems(dir, ['docs/http-api.md']);
  assert.equal(problems.length, 6, problems.join('\n'));
  assert.ok(!problems.some((line) => line.includes('/api/pages')));
  assert.ok(problems.some((line) => line.includes('retired route /api/vault')));
  assert.ok(problems.some((line) => line.includes('retired route /api/state')));
  assert.ok(
    problems.some((line) => line.includes('missing repository path server/policy/missing.ts')),
  );
  assert.ok(problems.some((line) => line.includes('OWNER_EFFECTS')));
  assert.ok(problems.some((line) => line.includes('companion.html')));
  assert.ok(problems.some((line) => line.includes('Current code restatement block')));
});

test('docs truth check reports relative Markdown links and images whose file is missing', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-docs-links-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files: Record<string, string> = {
    'README.md': 'Read the [guide](docs/Guide.md).\n',
    'docs/a file (1).md': 'Target.\n',
    'docs/Guide.md': [
      '[Home](../README.md#start), [folder](../docs/), [root](/README.md) and [top](#top).',
      '[Site](https://example.com/a.md), [mail](mailto:a@example.com) and [spaced](<a file (1).md>).',
      '[Encoded](a%20file%20(1).md "Title") and `[sample](sample.md)`.',
      '```md',
      '[fenced](fenced.md)',
      '```',
      'See [`gone`](gone.md#part) and ![shot](images/gone.png).',
      '[Wrong case](guide.md) and [odd](100%.md).',
      '',
      '[reference]: ../archive/gone.md',
    ].join('\n'),
  };
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await writeFile(join(dir, file), text);
  }
  assert.deepEqual(brokenLinkProblems(dir), [
    'docs/Guide.md:7: link to missing file gone.md#part',
    'docs/Guide.md:7: link to missing file images/gone.png',
    'docs/Guide.md:8: link to missing file guide.md',
    'docs/Guide.md:8: link to missing file 100%.md',
    'docs/Guide.md:10: link to missing file ../archive/gone.md',
  ]);
});
