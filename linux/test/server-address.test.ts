import assert from 'node:assert/strict';
import test from 'node:test';
import { parseServerAddress } from '../src/server-address.ts';

const origin = (typed: string) => {
  const address = parseServerAddress(typed);
  return address.ok ? address.origin : null;
};

test('an address keeps only its origin', () => {
  assert.equal(origin(' Botroom.Example.com '), 'https://botroom.example.com');
  assert.equal(
    origin('https://botroom.example.com:8443/b/x?card=1#a'),
    'https://botroom.example.com:8443',
  );
  assert.equal(origin('https://user:secret@botroom.example.com'), 'https://botroom.example.com');
});

test('plain http works only for this computer', () => {
  for (const typed of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000'])
    assert.equal(origin(typed), typed);
  for (const typed of [
    'http://botroom.example.com',
    'http://localhost.example.com',
    'http://192.168.1.5',
  ])
    assert.equal(origin(typed), null, typed);
});

test('text that is not a server address is refused with a reason', () => {
  for (const typed of [
    '',
    '  ',
    'a@example.test',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://',
    'two words',
  ])
    assert.equal(origin(typed), null, typed);
  assert.deepEqual(parseServerAddress('a@example.test'), {
    ok: false,
    message: 'That is an email address. Enter the address of your server.',
  });
});
