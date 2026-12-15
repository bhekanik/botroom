import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  ProviderKeys,
  deriveDataKey,
  encryptKey,
  decryptKey,
} from '../../server/vault/provider-keys.ts';
import type { ProviderKeyStatus, Sealed } from '../../server/vault/provider-keys.ts';

type Connected = Extract<ProviderKeyStatus, { connected: true }>;

const SECRET = 'test-secret-that-is-long-enough-1234';
const KEY = ['sk', 'or', 'v1', '0123456789abcdef'.repeat(3) + '0123456789ab'].join('-');

test('a key round-trips through AES-256-GCM and only the last four characters are kept in the clear', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-keys-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'app.sqlite');
  const db = new DatabaseSync(path);
  const keys = new ProviderKeys(db, SECRET);
  const status = keys.set('owner', 'openrouter', KEY) as Connected;
  assert.deepEqual(
    { connected: status.connected, readable: status.readable, last4: status.last4 },
    { connected: true, readable: true, last4: '89ab' },
  );
  assert.equal(keys.get('owner', 'openrouter'), KEY);
  assert.equal(keys.get('account:b', 'openrouter'), null);
  assert.equal(
    new ProviderKeys(db, SECRET).get('owner', 'openrouter'),
    KEY,
    'a restart derives the same data key',
  );
  db.close();
  const bytes = await readFile(path);
  assert.equal(bytes.includes(Buffer.from(KEY)), false);
  assert.equal(bytes.includes(Buffer.from(KEY.slice(6, 40))), false);
});

test('tampering, a copied row or a changed secret fails closed with a plain message', () => {
  const db = new DatabaseSync(':memory:');
  const keys = new ProviderKeys(db, SECRET);
  keys.set('owner', 'openrouter', KEY);
  const row = db.prepare('SELECT * FROM provider_keys').get() as Sealed;
  const dataKey = deriveDataKey(SECRET);
  const flip = (buffer: Uint8Array) => {
    const copy = Buffer.from(buffer);
    copy[0]! ^= 1;
    return copy;
  };
  for (const sealed of [
    { ...row, ciphertext: flip(row.ciphertext) },
    { ...row, tag: flip(row.tag) },
    { ...row, iv: flip(row.iv) },
  ]) {
    assert.throws(() => decryptKey(dataKey, 'owner', 'openrouter', sealed));
  }
  assert.throws(() => decryptKey(dataKey, 'account:b', 'openrouter', row));
  db.prepare(
    'INSERT INTO provider_keys SELECT ?, provider, version, iv, ciphertext, tag, last4, keyId, updated FROM provider_keys',
  ).run('account:b');
  assert.throws(() => keys.get('account:b', 'openrouter'), /can’t be read/);
  assert.equal((keys.status('account:b', 'openrouter') as Connected).readable, false);
  db.prepare('UPDATE provider_keys SET ciphertext=? WHERE account=?').run(
    flip(row.ciphertext),
    'owner',
  );
  assert.throws(
    () => keys.get('owner', 'openrouter'),
    (error: Error) => /can’t be read/.test(error.message) && !error.message.includes(KEY),
  );
  keys.set('owner', 'openrouter', KEY);
  assert.throws(
    () => new ProviderKeys(db, 'a-different-secret-entirely-9999').get('owner', 'openrouter'),
    /can’t be read/,
  );
  assert.throws(
    () => new ProviderKeys(db, null).set('owner', 'openrouter', KEY),
    /BETTER_AUTH_SECRET/,
  );
  assert.throws(() => deriveDataKey('short'), /secret/);
});

test('each save gets a fresh nonce and key id, so a Replace is visible to caches', () => {
  const keys = new ProviderKeys(new DatabaseSync(':memory:'), SECRET);
  const a = encryptKey(deriveDataKey(SECRET), 'owner', 'openrouter', KEY),
    b = encryptKey(deriveDataKey(SECRET), 'owner', 'openrouter', KEY);
  assert.notDeepEqual(a.iv, b.iv);
  assert.notDeepEqual(a.ciphertext, b.ciphertext);
  keys.set('owner', 'openrouter', KEY);
  const first = keys.keyId('owner', 'openrouter');
  keys.set('owner', 'openrouter', KEY.replace(/ab$/, 'cd'));
  const second = keys.keyId('owner', 'openrouter');
  assert.notEqual(first, second);
  assert.equal(keys.remove('owner', 'openrouter'), true);
  assert.equal(keys.keyId('owner', 'openrouter'), null);
  assert.deepEqual(keys.status('owner', 'openrouter'), { connected: false });
});

test('the derivation options leave the default key byte-identical, so rows saved before them still decrypt', async () => {
  const { hkdfSync, createCipheriv, randomBytes } = await import('node:crypto');
  const original = Buffer.from(
    hkdfSync(
      'sha256',
      Buffer.from(SECRET, 'utf8'),
      Buffer.from('botroom provider keys', 'utf8'),
      Buffer.from('botroom/provider-keys/v1 aes-256-gcm', 'utf8'),
      32,
    ),
  );
  assert.deepEqual(deriveDataKey(SECRET), original);
  assert.deepEqual(deriveDataKey(SECRET, {}), original);
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', original, iv);
  cipher.setAAD(Buffer.from('owner\0openrouter', 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(KEY, 'utf8'), cipher.final()]);
  assert.equal(
    decryptKey(deriveDataKey(SECRET), 'owner', 'openrouter', {
      iv,
      ciphertext,
      tag: cipher.getAuthTag(),
    }),
    KEY,
  );
  assert.notDeepEqual(
    deriveDataKey(SECRET, { context: Buffer.from('botroom/push-vapid/v1 aes-256-gcm', 'utf8') }),
    original,
  );
});
