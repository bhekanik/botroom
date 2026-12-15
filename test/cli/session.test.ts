import { session } from '../../scripts/cli/session.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('existing CLI sessions survive upgrades and new cookies follow paths and expiry', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-session-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = { XDG_CONFIG_HOME: dir };
  const origin = 'https://example.test';
  await mkdir(join(dir, 'botroom'));
  const file = join(dir, 'botroom', createHash('sha256').update(origin).digest('hex') + '.json');
  await writeFile(file, JSON.stringify([['existing', 'sample']]));
  const headers = new Headers();
  const update = session(origin, headers, '/api/access', env);
  assert.equal(headers.get('cookie'), 'existing=sample');
  update(
    new Response(null, {
      headers: [
        ['Set-Cookie', 'scoped=hello; Path=/api/v1; Secure'],
        ['Set-Cookie', 'old=gone; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT'],
      ],
    }),
    false,
  );
  const read = (path: string) => {
    const next = new Headers();
    session(origin, next, path, env);
    return next.get('cookie');
  };
  assert.equal(read('/api/access'), 'existing=sample');
  assert.equal(read('/api/v1/bots'), 'scoped=hello; existing=sample');
  session(origin, new Headers(), '/api/auth/sign-out', env)(new Response(), true);
  assert.equal(read('/api/v1/bots'), null);
});
