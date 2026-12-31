import test from 'node:test';
import assert from 'node:assert/strict';
import { renderEditorialBriefHtml } from '../../server/connectors/index.ts';
import { gmailSendInput } from '../../contracts/index.ts';
import { gmailMatches } from '../../server/connectors/managed/mail-schemas.ts';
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
  assert.match(html, /Nothing you need to know: Routine receipts and unchanged watches\./);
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
