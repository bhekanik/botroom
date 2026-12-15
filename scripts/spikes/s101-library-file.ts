import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { IncomingHttpHeaders } from 'node:http';
import { household } from '../../test/support/message-actions-fixture.ts';
import { createHttpServer } from '../../server/entry/index.ts';
import type { Access } from '../../server/access/index.ts';
import { parseLibraryList } from '../../contracts/generated/client.generated.mjs';
import { COMPUTER_FILE_BYTES } from '../../workers/protocol/computer-files.ts';

import type { TestContext } from 'node:test';
const cleanups: (() => unknown)[] = [];
try {
  const h = await household({
    after: (cleanup: () => unknown) => cleanups.push(cleanup),
  } as unknown as TestContext);
  const access = {
    identity: async (headers: IncomingHttpHeaders) =>
      headers['x-test-account']
        ? {
            accountId: headers['x-test-account'],
            context: 'ctx',
            owner: headers['x-test-account'] === 'bk',
          }
        : null,
  } as unknown as Access;
  const server = createHttpServer(h.runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanups.push(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const bot = h.runtime.createBot(
    { name: 'S101 Library', provider: 'openai', model: 'gpt-6-luna' },
    'owner',
  );
  const chat = await h.runtime.createChat(bot.id, 'Synthetic file handoff', null, 'owner');
  const db = h.runtime.store.db,
    checks: Record<string, unknown>[] = [];
  for (const [name, bytes] of [
    ['s101.unknown', Buffer.alloc(COMPUTER_FILE_BYTES, 0x61)],
    ['s101.html', Buffer.from('<script>globalThis.s101 = true</script>')],
  ] as const) {
    const id = randomUUID(),
      hash = createHash('sha256').update(bytes).digest('hex');
    db.prepare('INSERT INTO artifacts VALUES (?,?,?,?,?,?,?)').run(
      id,
      `saved:${id}`,
      name,
      bytes.length,
      hash,
      bytes,
      Date.now(),
    );
    db.prepare('INSERT INTO artifact_saves VALUES (?,?,?,?,?,?)').run(
      id,
      bot.id,
      chat.id,
      'synthetic',
      'owner',
      `s101:${id}`,
    );
    const listed = parseLibraryList(
      (await h.owner.get(`/api/v1/bots/${bot.id}/library`)).data,
    ).artifacts.find((row) => row.id === id)!;
    assert.equal(listed.name, name);
    assert.equal(listed.bytes, bytes.length);
    const url = `${origin}/api/v1/resources/artifact%3A${id}/content`;
    const response = await fetch(url, { headers: { 'x-test-account': 'bk' } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/octet-stream');
    assert.match(response.headers.get('content-disposition')!, /^attachment; filename\*=UTF-8''/);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(response.headers.get('content-security-policy')!, /sandbox/);
    const received = Buffer.from(await response.arrayBuffer());
    assert.equal(createHash('sha256').update(received).digest('hex'), hash);
    assert.equal((await fetch(url, { headers: { 'x-test-account': 'b-account' } })).status, 404);
    const anonymous = await fetch(url);
    assert.equal(anonymous.status, 401);
    checks.push({
      name,
      bytes: received.length,
      hash,
      safeAttachmentHeaders: true,
      otherAccount: 404,
      anonymous: 401,
    });
  }
  assert.equal(h.calls.length, 0, 'No model was called.');
  process.stdout.write(
    JSON.stringify({
      passed: true,
      checks,
      modelCalls: h.calls.length,
      limits:
        'Synthetic private-chat producer rows through the real Library API and resource download. No save_to_library path tool, file card, shared-chat isolation or live release acceptance is claimed.',
    }) + '\n',
  );
} finally {
  for (const cleanup of cleanups.reverse()) await cleanup();
}
