import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  contractClient,
  contractClientDeclarations,
  contractTypes,
  root,
  CLIENT_PATH,
  CLIENT_DECLARATIONS_PATH,
  TYPES_PATH,
} from '../../scripts/export-contract.ts';

test('the committed TypeScript types and client facade are those of the OpenAPI document the server serves', async () => {
  const committed = (file: string) => {
    const path = resolve(root, file);
    return existsSync(path) ? readFileSync(path, 'utf8') : null;
  };
  assert.ok(
    committed(TYPES_PATH) === (await contractTypes()),
    `Run npm run contract:export and commit ${TYPES_PATH}.`,
  );
  assert.ok(
    committed(CLIENT_PATH) === contractClient(),
    `Run npm run contract:export and commit ${CLIENT_PATH}.`,
  );
  assert.ok(
    committed(CLIENT_DECLARATIONS_PATH) === contractClientDeclarations(),
    `Run npm run contract:export and commit ${CLIENT_DECLARATIONS_PATH}.`,
  );
});
