import { expect, test } from 'vitest';
import { render } from '@testing-library/react';
import { SendMessage } from '@/decision-cards/approvals/SendMessage';
import {
  asciiForm,
  checkDraft,
  draftOf,
  segments,
  type OutgoingMessage,
} from '@/decision-cards/approvals/message-view';

const BASE: OutgoingMessage = {
  from: { account: 'bk@example.com', app: 'Gmail' },
  to: [{ name: 'Sam', address: 'sam@example.com' }],
  subject: 'Invoice',
  plain: 'Hello',
};

test('hidden, direction-changing, tag and control characters leave the text and become markers; tabs and new lines do not', () => {
  const tag = String.fromCodePoint(0xe0041);
  const { container } = render(
    <SendMessage
      message={{
        ...BASE,
        to: [{ name: 'S\u2066am', address: 'sam@example.com' }],
        subject: 'Pay\u202Eeciovni',
        plain: `a\u202Eb\u200Bc x${tag}y\u0007\tz\nend`,
      }}
    />,
  );
  const shown = (selector: string) => {
    const place = container.querySelector(selector)!.cloneNode(true) as HTMLElement;
    const marks = [...place.querySelectorAll('[role="img"]')].map((mark) => [
      mark.textContent,
      mark.getAttribute('aria-label'),
      mark.getAttribute('title'),
    ]);
    for (const mark of place.querySelectorAll('[role="img"]')) mark.remove();
    return { marks, text: place.textContent };
  };
  const RLO = ['RLO', 'hidden character: right-to-left override', 'U+202E right-to-left override'];
  expect(shown('[data-part="plain"] > p')).toEqual({
    marks: [
      RLO,
      ['ZWSP', 'hidden character: zero-width space', 'U+200B zero-width space'],
      ['TAG', 'hidden character: invisible tag character', 'U+E0041 invisible tag character'],
      ['CTRL', 'hidden character: control character', 'U+0007 control character'],
    ],
    text: 'abc xy\tz\nend',
  });
  expect(shown('[data-message-field="subject"] dd')).toEqual({ marks: [RLO], text: 'Payeciovni' });
  expect(shown('[data-message-field="to"] [data-address]')).toEqual({
    marks: [['LRI', 'hidden character: left-to-right isolate', 'U+2066 left-to-right isolate']],
    text: 'Sam <sam@example.com>',
  });
});

test('a domain with other alphabets shows its xn-- form, a plain domain does not', () => {
  expect(asciiForm('ex\u0430mple.com')).toBe('xn--exmple-4nf.com');
  expect(asciiForm('example.com')).toBeNull();
  const parts = segments(
    'Go to https://ex\u0430mple.com/login, then reply to sam@ex\u0430mple.com.',
  );
  expect(parts.filter((part) => part.kind === 'host')).toEqual([
    { kind: 'host', text: 'ex\u0430mple.com', ascii: 'xn--exmple-4nf.com' },
    { kind: 'host', text: 'ex\u0430mple.com', ascii: 'xn--exmple-4nf.com' },
  ]);
  expect(
    parts
      .map((part) => (part.kind === 'text' ? part.text : part.kind === 'host' ? part.text : ''))
      .join(''),
  ).toBe('Go to https://ex\u0430mple.com/login, then reply to sam@ex\u0430mple.com.');
  expect(segments('A café. Then tea.').some((part) => part.kind === 'host')).toBe(false);
});

test('the card shows Reply-To, each body part and attachments as text only, and flags parts that differ', () => {
  const message: OutgoingMessage = {
    ...BASE,
    replyTo: [{ address: 'reply@example.org' }],
    plain: 'Plain <b>words</b>',
    html: '<p>Other <img src="https://t.example/x.gif"> words</p><script>alert(1)</script><style>p{}</style><p>Pay <a href="https://pay.example/i/1">the invoice</a> &amp; <a href="https://a.example">https://a.example</a></p><img src="https://t.example/o.gif" alt="">',
    attachments: [{ name: 'invoice.pdf', type: 'application/pdf', size: 86_201 }],
  };
  const { container } = render(<SendMessage message={message} />);
  expect(container.querySelector('[data-message-field="reply-to"] dd')?.textContent).toBe(
    'reply@example.org',
  );
  expect(container.querySelector('[data-part="plain"]')?.textContent).toContain(
    'Plain <b>words</b>',
  );
  expect(container.querySelector('[data-part="html"]')?.textContent).toContain(
    'Other [image: https://t.example/x.gif] words',
  );
  expect(container.querySelector('[data-part="html"] > p:last-child')?.textContent).toBe(
    'Other [image: https://t.example/x.gif] words\nPay the invoice (https://pay.example/i/1) & https://a.example\n[image: https://t.example/o.gif]',
  );
  expect(container.querySelector('[data-parts-differ]')).toBeTruthy();
  expect(container.querySelector('[data-attachment]')?.textContent).toContain('invoice.pdf');
  expect(container.querySelector('b, img, script, a')).toBeNull();
});

const WITH_HTML: OutgoingMessage = {
  ...BASE,
  plain: 'Hi Sam',
  html: '<p>Hi Sam, pay now</p>',
  attachments: [
    { name: 'a.pdf', type: 'application/pdf', size: 10 },
    { name: 'b.zip', type: 'application/zip', size: 20 },
  ],
};

test('an untouched draft sends the message as it is; changing the plain text removes the HTML part; a removed attachment is dropped', () => {
  const check = checkDraft(WITH_HTML, draftOf(WITH_HTML));
  expect(check.changed).toBe(false);
  expect(check.message).toEqual(WITH_HTML);
  const text = checkDraft(WITH_HTML, { ...draftOf(WITH_HTML), plain: 'Hi Sam, call me first' });
  expect(text).toMatchObject({ changed: true, htmlDropped: true });
  expect(text.message.html).toBeUndefined();
  expect(text.message.plain).toBe('Hi Sam, call me first');
  expect(
    checkDraft(WITH_HTML, { ...draftOf(WITH_HTML), removed: [0] }).message.attachments,
  ).toEqual([WITH_HTML.attachments![1]]);
});
