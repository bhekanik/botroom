import { afterEach, expect, test, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { PolicyCardView } from '@/chat/cards/ApprovalCards';
import { resetDecisions } from '@/decision-cards';
import { renderWorkspace, snapshot, workspaceValue } from '../../workspace/harness';
import { EMAIL_CASES, INVITE_CASES } from '../../../../test/support/send-card-cases';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetDecisions();
});

const HIDDEN = /[​⁠‮]/gu;
const count = (text: string) => text.match(HIDDEN)?.length ?? 0;
const withoutMarks = (node: Element | null) => {
  const copy = node!.cloneNode(true) as Element;
  copy.querySelectorAll('[data-mark]').forEach((mark) => mark.remove());
  return copy.textContent;
};

const CARD = (tool: string, args: Record<string, unknown>, reason: string) => ({
  id: 'card-s',
  chatId: 'here',
  fingerprint: 'fp',
  revision: 2,
  status: 'pending',
  deadline: Date.now() + 60_000,
  created: Date.now(),
  payload: {
    kind: 'tool',
    tool,
    args,
    exact: 'x',
    rootRunId: 'root',
    account: 'owner',
    botId: 'bot',
    principals: ['bot'],
    review: { reason, flagged: [], write: true },
    labels: { integrity: 'trusted', confidentiality: 'private', sources: [] },
  },
});
const view = (card: ReturnType<typeof CARD>) =>
  renderWorkspace(
    <PolicyCardView card={snapshot({ policyCards: [card] }).policyCards[0]!} />,
    workspaceValue(snapshot({ policyCards: [card] })),
  );
const field = (name: string) => document.querySelector(`[data-message-field="${name}"] dd`);

test.each(EMAIL_CASES)(
  'the email card shows every field it sends, as written: $name',
  ({ email }) => {
    const args = { connectionId: 'c1', from: 'second@example.test', ...email };
    view(CARD('gmail_send', args, 'This email goes to people outside Botroom.'));
    const people = (name: string) =>
      [...document.querySelectorAll(`[data-message-field="${name}"] [data-address]`)].map(
        (item) => item.textContent,
      );
    expect(people('to')).toEqual(email.to);
    expect(people('cc')).toEqual(email.cc ?? []);
    expect(people('bcc')).toEqual(email.bcc ?? []);
    expect(field('from')!.textContent).toBe('second@example.test · Gmail');
    expect(withoutMarks(field('subject'))).toBe(email.subject.replace(HIDDEN, ''));
    const text = document.querySelector('[data-part="plain"] p:last-child')!;
    expect(withoutMarks(text)).toBe(email.body.replace(HIDDEN, ''));
    expect(text.querySelectorAll('[data-mark]')).toHaveLength(count(email.body));
    expect(
      document.querySelectorAll('[data-send-message] a, [data-send-message] img'),
    ).toHaveLength(0);
  },
);

test.each(INVITE_CASES)(
  'the invitation card shows every field it sends, as written: $name',
  ({ event }) => {
    const args = { connectionId: 'c1', account: 'second@example.test', ...event };
    view(CARD('google_calendar_create_event', args, 'Google emails an invitation to people.'));
    const row = (key: string) => document.querySelector(`[data-write-field="${key}"] dd`);
    expect(withoutMarks(row('title'))).toBe(event.title.replace(HIDDEN, ''));
    expect(row('account')!.textContent).toBe('second@example.test');
    expect(row('attendees')!.textContent).toBe(event.attendees.join(', '));
    expect(row('start')!.textContent).toContain(`(${event.start})`);
    expect(row('end')!.textContent).toContain(`(${event.end})`);
    expect(row('location')?.textContent).toBe(event.location);
    const note = row('description');
    expect(note ? withoutMarks(note) : undefined).toBe(event.description?.replace(HIDDEN, ''));
    expect(note?.querySelectorAll('[data-mark]') ?? []).toHaveLength(
      count(event.description ?? ''),
    );
    expect(document.querySelectorAll('[data-write-note]').length > 0).toBe(
      count(`${event.title}${event.description ?? ''}`) > 0,
    );
    expect(screen.getByText(/Google emails an invitation/)).toBeTruthy();
  },
);
