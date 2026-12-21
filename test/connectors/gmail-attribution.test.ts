import assert from 'node:assert/strict';
import test from 'node:test';
import {
  botChatUrl,
  isOwnOnlyEmail,
  withBotroomEmailFooter,
} from '../../server/connectors/managed/gmail-attribution.ts';
import { gmailWebUrl } from '../../server/connectors/managed/mail-schemas.ts';
import { mailQuery } from '../../server/connectors/managed/mxr-read.ts';
import { compactGmailMessage } from '../../server/connectors/managed/mail-format.ts';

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

test('compactGmailMessage strips huge attachment IDs, headers, and HTML styles into structured text and links', () => {
  const raw = {
    messageId: '1a298b06842db75a',
    threadId: '1a298b06842db75a',
    subject: 'Your receipt #2490-7709',
    sender: 'Billing <billing@example.com>',
    to: 'owner@example.com',
    messageTimestamp: '2026-12-21T13:00:27Z',
    labelIds: ['INBOX', 'UNREAD'],
    attachmentList: [
      {
        attachmentId: 'A'.repeat(450),
        filename: 'Invoice-0057.pdf',
        mimeType: 'application/pdf',
      },
    ],
    messageText:
      '<html><head><style>' +
      '.x{color:red}'.repeat(2000) +
      '</style></head><body><p>Paid &pound;63.56 on 21 Dec.</p><a href="https://billing.example.com/receipt/2490">View receipt</a><img src="https://cdn.example.com/logo.png"></body></html>',
    payload: {
      headers: [
        { name: 'DKIM-Signature', value: 'x'.repeat(2000) },
        { name: 'Received', value: 'y'.repeat(2000) },
      ],
    },
  };

  const compact = compactGmailMessage(raw) as {
    messageId: string;
    subject: string;
    from: string;
    date: string;
    messageText: string;
    links: string[];
    attachments: Array<{ filename: string; mimeType: string }>;
  };
  assert.equal(compact.messageId, '1a298b06842db75a');
  assert.equal(compact.subject, 'Your receipt #2490-7709');
  assert.equal(compact.from, 'Billing <billing@example.com>');
  assert.equal(compact.date, '2026-12-21T13:00:27Z');
  assert.match(compact.messageText, /Paid £63\.56 on 21 Dec\./);
  assert.doesNotMatch(compact.messageText, /color:red/);
  assert.deepEqual(compact.links, ['https://billing.example.com/receipt/2490']);
  assert.deepEqual(compact.attachments, [
    { filename: 'Invoice-0057.pdf', mimeType: 'application/pdf' },
  ]);
  assert.ok(JSON.stringify(compact).length < 1000);
});
