export type EmailCase = {
  name: string;
  email: { to: string[]; cc?: string[]; bcc?: string[]; subject: string; body: string };
};

export const EMAIL_CASES: readonly EmailCase[] = [
  {
    name: 'plain text with Cc and Bcc',
    email: {
      to: ['first@example.test'],
      cc: ['cc@example.test'],
      bcc: ['bcc@example.test'],
      subject: 'Plain plan',
      body: 'Fictional body.\nSecond line.',
    },
  },
  {
    name: 'recipients keep the order they were given in',
    email: {
      to: ['zed@example.test', 'abe@example.test', 'mia@example.test'],
      cc: ['yan@example.test', 'bo@example.test'],
      subject: 'Order',
      body: 'Order check.',
    },
  },
  {
    name: 'unicode, emoji and a combining mark',
    email: {
      to: ['first@example.test'],
      subject: 'Café ☕ 日本語 é',
      body: 'Zoë 👩‍👩‍👧 naïve — “quoted”   non-breaking',
    },
  },
  {
    name: 'CRLF line ends and a tab',
    email: {
      to: ['first@example.test'],
      subject: 'Lines',
      body: 'one\r\ntwo\r\n\r\nthree\tfour',
    },
  },
  {
    name: 'trailing spaces and blank lines at the end',
    email: {
      to: ['first@example.test'],
      subject: 'Space',
      body: '  indented\ntrailing   \n \n\n',
    },
  },
  {
    name: 'HTML-looking text is sent as plain text',
    email: {
      to: ['first@example.test'],
      subject: 'Markup <b>x</b> &amp;',
      body: '<p>Hi <a href="https://a.example/x">there</a></p> &amp; <img src="https://t.example/o.gif">',
    },
  },
  {
    name: 'hidden characters stay in the text',
    email: {
      to: ['first@example.test'],
      subject: 'Pay​ now',
      body: 'Safe‮txt.exe​⁠ end',
    },
  },
];

export const BARE_CR_BODIES: readonly string[] = ['one\rtwo', 'one\r\ntwo\r', '\rone'];

export const LINE_BREAK_SUBJECTS: readonly string[] = [
  'Two\nlines',
  'Two\r\nlines',
  'Tab\tsubject',
];

export type InviteCase = {
  name: string;
  event: {
    title: string;
    start: string;
    end: string;
    attendees: string[];
    location?: string;
    description?: string;
  };
};

export const INVITE_CASES: readonly InviteCase[] = [
  {
    name: 'two attendees, a place and a note',
    event: {
      title: 'Planning',
      start: '2026-12-01T09:00:00+02:00',
      end: '2026-12-01T10:00:00+02:00',
      attendees: ['zed@example.test', 'abe@example.test'],
      location: 'Room 4',
      description: 'Bring notes.\r\nSecond line.  ',
    },
  },
  {
    name: 'unicode title and a note with trailing space',
    event: {
      title: 'Café ☕ 日本語',
      start: '2026-12-02T09:00:00Z',
      end: '2026-12-02T09:30:00Z',
      attendees: ['first@example.test'],
      description: 'Zoë ​ hidden\n\n',
    },
  },
];
