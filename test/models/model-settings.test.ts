import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { OPENAI } from '../support/model-ids.fixture.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake as standIn } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';

import type { Access } from '../../server/access/index.ts';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';

type Choice = NonNullable<RuntimeOptions['modelChoices']>[number];

test('only the owner undoes a model setting or removes the ranking key, and another account never sees that key', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-models-'));
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: OPENAI.map((id) =>
      standIn<Choice>({ provider: 'openai', id, name: id, input: ['text', 'image'] }),
    ),
  });
  const access = standIn<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-account']!,
      context: 'ctx',
      owner: (headers as Record<string, string>)['x-test-account'] === 'bk',
    }),
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (who: string, path: string, body: unknown) =>
    viaV1(url, path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-account': who },
      body: JSON.stringify(body),
    });
  const saved = runtime.modelSettings.set('picker', { show: ['gpt-5.5'] });
  assert.equal(
    (
      await post('b-account', '/api/v1/model-settings/picker/undo', {
        id: saved.auditId,
        expectedRevision: saved.auditId,
      })
    ).status,
    403,
  );
  assert.deepEqual(runtime.modelSettings.picker(), { show: ['gpt-5.5'], hide: [] });
  assert.equal(
    (await post('b-account', '/api/v1/providers/openrouter/rankings/key/remove', {})).status,
    403,
  );
  const other = (
    await (
      await fetch(`${url}/api/v1/providers/openrouter`, {
        headers: { 'x-test-account': 'b-account' },
      })
    ).json()
  ).data;
  assert.deepEqual(Object.keys(other.rankings).sort(), ['fetched', 'mode', 'revision']);

  assert.throws(
    () => runtime.modelSettings.set('new_bot', { provider: 'openai', model: 'gpt-6-luna' }),
    /main orchestrator/i,
  );
  runtime.modelSettings.set('dream', { provider: 'openai', model: 'gpt-6-luna' });
  assert.deepEqual(runtime.modelSettings.job('dream'), {
    provider: 'openai',
    model: 'gpt-6-luna',
  });
});
