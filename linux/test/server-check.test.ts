import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkServer, type Reply } from '../src/server-check.ts';
import { readSettings, writeSettings } from '../src/settings.ts';

const SERVER = 'https://botroom.example.com';
const check = async (reply: Reply) => {
  const asked: string[] = [];
  const result = await checkServer(SERVER, async (url) => {
    asked.push(url);
    return reply;
  });
  assert.deepEqual(asked, [`${SERVER}/api/access`]);
  return result.ok ? 'ok' : result.message;
};
const answer = (body: string, status = 200): Reply => ({ kind: 'answer', status, body });

test('a Botroom server is accepted', async () => {
  assert.equal(await check(answer('{"user":null,"setupRequired":false}')), 'ok');
});

test('every other answer says what to do', async () => {
  assert.match(await check(answer('<html>')), /not a Botroom server/);
  assert.match(await check(answer('null')), /not a Botroom server/);
  assert.match(await check(answer('{"setupRequired":true}', 404)), /not a Botroom server/);
  assert.match(await check(answer('', 502)), /has a problem right now/);
  assert.match(
    await check({ kind: 'failed', reason: 'net::ERR_NAME_NOT_RESOLVED' }),
    /can’t reach/,
  );
  assert.match(
    await check({ kind: 'failed', reason: 'net::ERR_CERT_AUTHORITY_INVALID' }),
    /certificate/,
  );
  assert.match(
    await check({ kind: 'redirect', to: 'https://sign-in.example.net/start' }),
    /leads to https:\/\/sign-in\.example\.net\./,
  );
  assert.match(await check({ kind: 'redirect', to: '/elsewhere' }), /not a Botroom server/);
});

test('settings survive a restart, and a damaged file starts again', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'botroom-app-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const file = join(folder, 'new/settings.json');
  const saved = { server: SERVER, shortcut: 'Alt+Super+B', conversation: '/b/a/c/1' };
  const empty = { server: null, shortcut: null, conversation: null };
  assert.deepEqual(readSettings(file), empty);
  writeSettings(file, saved);
  assert.deepEqual(readSettings(file), saved);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  writeFileSync(file, readFileSync(file, 'utf8').replace('https:', 'ftp:'));
  assert.equal(readSettings(file).server, null);
  writeFileSync(file, '{');
  assert.deepEqual(readSettings(file), empty);
});
