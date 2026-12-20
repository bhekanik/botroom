import assert from 'node:assert/strict';
import test from 'node:test';
import {
  botChatUrl,
  isOwnOnlyEmail,
  withBotroomEmailFooter,
} from '../../server/connectors/managed/gmail-attribution.ts';
import { gmailWebUrl } from '../../server/connectors/managed/mail-schemas.ts';
import { mailQuery } from '../../server/connectors/managed/mxr-read.ts';

test('botChatUrl builds encoded chat deep link only for http(s) origins', () => {
  assert.equal(
    botChatUrl('https://botroom.example.com/', 'bot-123'),
    'https://botroom.example.com/b/bot-123',
  );
  assert.equal(botChatUrl('http://127.0.0.1:4310', 'pa 1'), 'http://127.0.0.1:4310/b/pa%201');
  assert.equal(botChatUrl('javascript:alert(1)', 'bot-1'), null);
  assert.equal(botChatUrl('', 'bot-1'), null);
  assert.equal(botChatUrl('https://botroom.example.com', ''), null);
});

test('isOwnOnlyEmail matches only when every recipient belongs to the owner', () => {
  const own = ['owner@example.com', 'work@example.org'];
  assert.equal(isOwnOnlyEmail({ to: ['Owner@Example.com'] }, own), true);
  assert.equal(isOwnOnlyEmail({ to: ['owner@example.com'], cc: ['work@example.org'] }, own), true);
  assert.equal(
    isOwnOnlyEmail({ to: ['owner@example.com'], cc: ['external@example.net'] }, own),
    false,
  );
  assert.equal(isOwnOnlyEmail({ to: [] }, own), false);
});

test('withBotroomEmailFooter stamps HTML and plain-text own emails once without duplicating', () => {
  const html = withBotroomEmailFooter(
    {
      to: ['owner@example.com'],
      subject: 'Morning brief',
      body: '<html><body><p>Hello</p></body></html>',
      isHtml: true,
    },
    { botName: 'PA', chatUrl: 'https://botroom.example.com/b/pa-1' },
  );
  assert.match(
    String(html.body),
    /max-width:560px;margin:16px auto 0;.*Sent by PA via Botroom.*https:\/\/botroom\.example\.com\/b\/pa-1.*<\/body>/s,
  );
  const twice = withBotroomEmailFooter(html, {
    botName: 'PA',
    chatUrl: 'https://botroom.example.com/b/pa-1',
  });
  assert.equal(twice.body, html.body);

  const plain = withBotroomEmailFooter(
    { to: ['owner@example.com'], subject: 'Morning brief', body: 'Hello there', isHtml: false },
    { botName: 'PA', chatUrl: 'https://botroom.example.com/b/pa-1' },
  );
  assert.equal(
    plain.body,
    'Hello there\n\n---\nSent by PA via Botroom\nOpen PA in Botroom: https://botroom.example.com/b/pa-1',
  );
});

test('mailQuery normalizes ISO timestamps, sender filters, and blank optional text filters', () => {
  assert.equal(
    mailQuery({ text: '', after: '2026-12-17T18:00:00Z' }, 'current'),
    'in:anywhere after:2026-12-17',
  );
  assert.equal(
    mailQuery({ after: '2026-12-17T00:00:00+02:00', before: '2026-12-18T00:00:00Z' }, 'indexed'),
    'after:2026-12-17 before:2026-12-18',
  );
  assert.equal(
    mailQuery({ from: 'Billing@Example.COM' }, 'current'),
    'in:anywhere from:"billing@example.com"',
  );
  assert.equal(
    mailQuery({ from: 'Example Billing' }, 'current'),
    'in:anywhere from:"Example Billing"',
  );
  assert.equal(mailQuery({ from: 'example.com' }, 'indexed'), 'from:"example.com"');
  assert.throws(() => mailQuery({ from: '" OR to:other' }, 'current'), /quotes, backslashes/i);
  assert.throws(() => mailQuery({ text: '   ' }, 'current'), /at least one mail search filter/i);
});

test('gmailWebUrl builds multi-account authuser links pointing to #all', () => {
  assert.equal(
    gmailWebUrl('person@example.org', 'msg123', 'thr456'),
    'https://mail.google.com/mail/?authuser=person%40example.org#all/thr456',
  );
  assert.equal(
    gmailWebUrl('person@example.org', 'msg123'),
    'https://mail.google.com/mail/?authuser=person%40example.org#all/msg123',
  );
});
