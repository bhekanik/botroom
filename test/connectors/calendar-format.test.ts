import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compactCalendarPayload,
  compactManagedReadPayload,
} from '../../server/connectors/managed/calendar-format.ts';
import { googleAuthorization } from '../../server/connectors/managed/google-account.ts';

test('compactCalendarPayload strips Google Calendar boilerplate while keeping schedule fields', () => {
  const raw = {
    kind: 'calendar#events',
    etag: '"etag-cal"',
    summary: 'Personal',
    timeZone: 'Europe/London',
    accessRole: 'owner',
    defaultReminders: [{ method: 'popup', minutes: 10 }],
    items: [
      {
        kind: 'calendar#event',
        etag: '"etag-1"',
        id: 'evt-1',
        status: 'confirmed',
        summary: 'Flight BA 56',
        transparency: 'transparent',
        description: 'A'.repeat(400),
        start: { dateTime: '2026-12-18T14:15:00Z' },
        end: { dateTime: '2026-12-18T15:30:00Z' },
        iCalUID: 'uid-1',
        sequence: 2,
        organizer: { email: 'owner@example.com', self: true },
        attendees: [
          { email: 'owner@example.com', responseStatus: 'accepted', self: true, organizer: true },
          { email: 'guest@example.com', displayName: 'Guest', responseStatus: 'needsAction' },
        ],
        conferenceData: {
          conferenceSolution: { iconUri: 'https://example.com/huge-icon.png', name: 'Meet' },
          entryPoints: [
            { entryPointType: 'video', uri: 'https://meet.example.com/abc-def' },
            { entryPointType: 'phone', uri: 'tel:+44123456' },
          ],
        },
        htmlLink: 'https://calendar.google.com/event?eid=123',
      },
    ],
  };

  const compact = compactCalendarPayload('google_calendar_events', raw) as {
    summary: string;
    timeZone: string;
    items: Array<Record<string, unknown>>;
  };
  assert.equal(compact.summary, 'Personal');
  assert.equal(compact.timeZone, 'Europe/London');
  assert.equal('etag' in compact, false);
  assert.equal('defaultReminders' in compact, false);
  const evt = compact.items[0]!;
  assert.equal(evt.id, 'evt-1');
  assert.equal(evt.summary, 'Flight BA 56');
  assert.equal(evt.transparency, 'transparent');
  assert.equal(evt.meetLink, 'https://meet.example.com/abc-def');
  assert.equal(evt.htmlLink, 'https://calendar.google.com/event?eid=123');
  assert.equal('etag' in evt, false);
  assert.equal('iCalUID' in evt, false);
  assert.equal('conferenceData' in evt, false);
  assert.ok(String(evt.description).length <= 300);
  assert.equal((evt.attendees as unknown[]).length, 2);
});

test('compactCalendarPayload trims google_calendar_list entries cleanly', () => {
  const raw = {
    kind: 'calendar#calendarList',
    etag: '"list-etag"',
    items: [
      {
        kind: 'calendar#calendarListEntry',
        etag: '"c1"',
        id: 'family@group.calendar.google.com',
        summary: 'Original Name',
        summaryOverride: 'Family Calendar',
        accessRole: 'writer',
        timeZone: 'Europe/London',
        selected: true,
        backgroundColor: '#9fe1e7',
        defaultReminders: [{ method: 'popup', minutes: 10 }],
      },
    ],
  };
  const compact = compactCalendarPayload('google_calendar_list', raw) as {
    items: Array<Record<string, unknown>>;
  };
  assert.deepEqual(compact, {
    items: [
      {
        id: 'family@group.calendar.google.com',
        summary: 'Family Calendar',
        accessRole: 'writer',
        timeZone: 'Europe/London',
        selected: true,
      },
    ],
  });
});

test('compactCalendarPayload also compacts calendars and events arrays from managed adapters', () => {
  const listCompact = compactCalendarPayload('google_calendar_list', {
    calendars: [
      {
        id: 'work@example.com',
        summary: 'Work',
        primary: true,
        accessRole: 'owner',
        backgroundColor: '#16a765',
        conferenceProperties: { allowedConferenceSolutionTypes: ['hangoutsMeet'] },
        defaultReminders: [{ method: 'popup', minutes: 10 }],
      },
    ],
  }) as { calendars: Array<Record<string, unknown>> };
  assert.deepEqual(listCompact, {
    calendars: [
      {
        id: 'work@example.com',
        summary: 'Work',
        primary: true,
        accessRole: 'owner',
      },
    ],
  });

  const eventsCompact = compactCalendarPayload('google_calendar_events', {
    events: [
      {
        id: 'evt-2',
        summary: 'Team Sync',
        start: { dateTime: '2026-12-21T19:00:00Z' },
        end: { dateTime: '2026-12-21T20:00:00Z' },
        etag: '"ignored"',
      },
    ],
  }) as { events: Array<Record<string, unknown>> };
  assert.equal(eventsCompact.events[0]?.id, 'evt-2');
  assert.equal('etag' in (eventsCompact.events[0] ?? {}), false);
});

test('googleAuthorization requests calendar.readonly alongside calendar.events.owned', () => {
  const auth = googleAuthorization(['calendar'], {
    clientId: 'cid',
    clientSecret: 'csec',
  });
  assert.equal(
    auth.credentials.scopes,
    'https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/calendar.events.owned,https://www.googleapis.com/auth/calendar.readonly',
  );
});

test('compactManagedReadPayload compacts github_commit files and strips boilerplate URLs', () => {
  const raw = {
    sha: 'abc1234567890',
    node_id: 'MDY6Q29tbWl0',
    html_url: 'https://github.com/example/repo/commit/abc1234',
    commit: {
      message: 'Fix fixture token in test suite',
      author: { name: 'Dev', email: 'dev@example.com', date: '2026-12-20T04:13:29Z' },
      tree: { sha: 'tree-sha', url: 'https://api.github.com/repos/example/repo/git/trees/1' },
    },
    author: { login: 'devuser', avatar_url: 'https://avatars.example.com/1' },
    parents: [{ sha: 'parent-1', url: 'https://api.github.com/repos/example/repo/commits/p1' }],
    stats: { total: 4, additions: 2, deletions: 2 },
    files: Array.from({ length: 35 }, (_, i) => ({
      sha: `f-${i}`,
      filename: `test/fixture-${i}.ts`,
      status: 'modified',
      additions: 1,
      deletions: 1,
      blob_url: `https://github.com/example/repo/blob/abc1234/test/fixture-${i}.ts`,
      patch: 'x'.repeat(2000),
    })),
  };

  const compact = compactManagedReadPayload('github_commit', raw) as {
    sha: string;
    message: string;
    author: Record<string, unknown>;
    files: Array<Record<string, unknown>>;
    filesTruncated?: number;
  };
  assert.equal(compact.sha, 'abc1234567890');
  assert.equal(compact.message, 'Fix fixture token in test suite');
  assert.equal(compact.author.login, 'devuser');
  assert.equal('parents' in compact, false);
  assert.equal('node_id' in compact, false);
  assert.equal(compact.files.length, 30);
  assert.equal(compact.filesTruncated, 5);
  assert.equal('blob_url' in compact.files[0]!, false);
  assert.ok(String(compact.files[0]!.patch).length <= 1500);
});
