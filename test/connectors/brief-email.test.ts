import test from 'node:test';
import assert from 'node:assert/strict';
import { renderEditorialBriefHtml } from '../../server/connectors/index.ts';
import { gmailSendInput } from '../../contracts/index.ts';
import { gmailMatches } from '../../server/connectors/managed/mail-schemas.ts';
import { withBotroomEmailFooter } from '../../server/connectors/managed/gmail-attribution.ts';
import { z } from 'zod';

const schema = gmailSendInput(z.string().optional());

test('renderEditorialBriefHtml builds styled pills, exact counts, radar table, and diary shading', () => {
  const html = renderEditorialBriefHtml({
    title: 'Morning brief',
    subtitle: 'Wednesday 30 December 2026 · UK time',
    urgent: [
      {
        title: 'Decide on 19:00 Team Sync',
        detail: 'Overlaps protected family window.',
        tag: 'clash',
        due: 'Today 19:00',
        links: [
          { label: 'Open event', url: 'https://calendar.google.com/event/1', primary: true },
          { label: 'Ask PA', url: 'https://example.test/b/pa?draft=Move%2019:00%20sync' },
        ],
      },
      {
        title: 'Confirm new SSH key',
        detail: 'Added 29 Dec 15:52.',
        tag: 'security',
        links: [{ label: 'Review keys', url: 'https://github.com/settings/keys', primary: true }],
      },
    ],
    upcoming: [
      {
        when: '28 Jan',
        title: 'Decide whether to renew sample.example',
        detail: 'Annual renewal $14.28.',
        links: [{ label: 'Billing', url: 'https://billing.example.test' }],
      },
    ],
    fyi: [
      {
        topic: 'Invoice',
        detail: 'Monthly invoice settled automatically.',
      },
    ],
    diary: [
      {
        day: 'Today',
        events: [
          { time: '13:00', title: 'Weekly planning', url: 'https://calendar.google.com/event/2' },
          { time: '19:00', title: 'Family time', protected: true },
          { time: '19:00', title: 'Team Sync', note: 'overlaps family time', clash: true },
        ],
      },
    ],
    quietNote: 'Routine receipts and unchanged watches.',
  });

  assert.match(html, /2 need you &middot; 1 coming up &middot; 1 to know/);
  assert.match(html, /Needs you now/);
  assert.match(html, /Coming up &middot; On radar/);
  assert.match(html, /border:1px solid #d4d1c9;border-radius:7px/);
  assert.match(html, /background:#18181b;color:#ffffff/);
  assert.match(html, /background:#fdf2ee/);
  assert.match(html, /background:#fef3c7/);
  assert.match(html, /Checked, nothing to report: Routine receipts and unchanged watches\./);
});

test('renderEditorialBriefHtml escapes HTML and renders empty-urgent state cleanly', () => {
  const html = renderEditorialBriefHtml({
    title: 'Afternoon <script>alert(1)</script>',
    subtitle: 'Quiet day',
    urgent: [],
  });
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /Nothing needs your action right now\./);
});

test('gmailSendInput accepts brief without body and rejects empty payloads', () => {
  const withBrief = schema.safeParse({
    to: ['owner@example.test'],
    subject: 'Morning brief',
    brief: {
      title: 'Morning brief',
      subtitle: 'Wednesday',
      urgent: [],
    },
  });
  assert.equal(withBrief.success, true);

  const empty = schema.safeParse({
    to: ['owner@example.test'],
    subject: 'Empty',
  });
  assert.equal(empty.success, false);
});

test('gmailMatches retains up to 50 results before flagging hasMore', () => {
  const makeRows = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      messageId: (i + 1).toString(16).padStart(8, '0'),
      subject: `Message ${i + 1}`,
      sender: 'sender@example.test',
      messageTimestamp: '2026-12-30T10:00:00Z',
    }));

  const thirtyFive = gmailMatches({ messages: makeRows(35) });
  assert.equal(thirtyFive.messages.length, 35);
  assert.equal(thirtyFive.hasMore, false);

  const fiftyFive = gmailMatches({ messages: makeRows(55) });
  assert.equal(fiftyFive.messages.length, 50);
  assert.equal(fiftyFive.hasMore, true);
});

test('brief previews flag incomplete checks before a qualified all-clear', () => {
  const data = {
    title: 'Brief',
    subtitle: 'Today',
    urgent: [],
    coverage: 'Tasks <offline>',
    emptyUrgentMessage: 'Everything checked.',
  };
  const html = renderEditorialBriefHtml(data);
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<meta name="color-scheme" content="light dark">/);
  assert.match(html, /<meta name="supported-color-schemes" content="light dark">/);
  assert.match(html, /@media \(prefers-color-scheme: dark\)/);
  assert.match(html, /display:none;[^>]*>Coverage: Tasks &lt;offline&gt;/);
  assert.match(html, /<strong>Coverage:<\/strong>[\s\S]*in the sources I could check/);
  assert.doesNotMatch(html, /Everything checked|0 need you/);
  assert.match(renderEditorialBriefHtml({ ...data, urgent: [{ title: 'Decide' }] }), /1 needs you/);
});

test('oversized diary is clipped at complete rows, with urgent actions and footer intact', () => {
  const brief = {
    title: 'Brief',
    subtitle: 'Today',
    urgent: [
      {
        title: 'Review via Botroom',
        links: [{ label: 'Open', url: 'https://example.test/action' }],
      },
    ],
    diary: Array.from({ length: 5 }, (_, d) => ({
      day: 'Day ' + d,
      events: Array.from({ length: 20 }, (_, i) => ({
        title: 'Event ' + d + '-' + i + '界'.repeat(100),
        time: '13:00',
      })),
    })),
  };
  const body = renderEditorialBriefHtml(brief);
  assert.equal(body, renderEditorialBriefHtml(brief));
  assert.match(body, /Event 0-0/);
  assert.doesNotMatch(body, /Event 4-19/);
  assert.match(body, /items omitted/);
  assert.match(body, /href="https:\/\/example.test\/action"/);
  const stamped = withBotroomEmailFooter(
    { body, isHtml: true },
    { botName: 'Assistant', chatUrl: 'https://example.test/b/assistant' },
  );
  const html = String(stamped.body);
  assert.ok(Buffer.byteLength(html) < 30 * 1024);
  assert.match(html, /max-width:600px;[^"]*color:#52525B;[^>]*>Sent by Assistant via Botroom/);
  assert.match(html, /Open Assistant in Botroom<\/a><\/div><\/body><\/html>$/);
  assert.equal(withBotroomEmailFooter(stamped, {}).body, html);
});

test('even maximum escaped urgent fields and long links fit with every action title', () => {
  const fill = (n: number) => '"'.repeat(n);
  const brief = schema.parse({
    to: ['owner@example.test'],
    subject: 'Brief',
    brief: {
      title: fill(80),
      subtitle: fill(140),
      coverage: fill(260),
      sunset: fill(80),
      quietNote: fill(260),
      urgent: Array.from({ length: 12 }, (_, i) => ({
        tag: 'security',
        due: fill(60),
        title: `Item ${i} ` + fill(152),
        detail: fill(320),
        links: Array(4).fill({ label: 'Open', url: 'https://example.test/?q=' + '&'.repeat(2000) }),
      })),
      upcoming: Array(20).fill({ when: 'Today', title: fill(140) }),
      fyi: Array(15).fill({ topic: 'Topic', detail: fill(260) }),
    },
  }).brief!;
  const body = renderEditorialBriefHtml(brief);
  for (let i = 0; i < 12; i++) assert.ok(body.includes(`Item ${i} `));
  assert.match(body, /35 lower-priority items omitted/);
  assert.match(body, /details or links were omitted/);
  const html = String(
    withBotroomEmailFooter(
      { body, isHtml: true },
      { botName: 'Assistant', chatUrl: 'https://example.test/b/assistant' },
    ).body,
  );
  assert.ok(Buffer.byteLength(html) < 30 * 1024);
  assert.match(html, /Open Assistant in Botroom/);
});
