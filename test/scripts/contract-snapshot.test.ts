import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { contractSnapshot, root, SNAPSHOT_PATH } from '../../scripts/export-contract.ts';

test(
  'the Swift package holds the OpenAPI document the server serves',
  { skip: !existsSync(resolve(root, 'apple')) && 'no apple/ folder on this branch' },
  () => {
    const path = resolve(root, SNAPSHOT_PATH);
    const current = existsSync(path) ? readFileSync(path, 'utf8') : null;
    assert.ok(
      current === contractSnapshot(),
      `Run npm run contract:export and commit ${SNAPSHOT_PATH}.`,
    );
  },
);

type Schema = { $ref?: string; properties: Record<string, Schema> };

test('transcript.read answers with a page of entries and a window', async () => {
  const { openApiDocument } = await import('../../server/http/openapi-document.ts');
  const schemas = openApiDocument().components.schemas as Record<string, Schema>;
  const page = schemas.TranscriptEnvelope!.properties.data!;
  const data = page.$ref ? schemas[page.$ref.split('/').at(-1)!]! : page;
  assert.ok(
    data.properties.entries && data.properties.window,
    'TranscriptEnvelope.data must be the transcript page',
  );
});
