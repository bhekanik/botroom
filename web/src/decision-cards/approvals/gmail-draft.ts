import { parseGmailSendEdit } from '../../../../contracts/generated/client.generated.mjs';
import type { ToolReview } from '@/trust';
import { checkDraft, type Draft, type OutgoingMessage } from './message-view';

const addresses = (items: string[]) => items.map((address) => ({ address }));

export function gmailMessage(args: ToolReview['args']): OutgoingMessage | null {
  const parsed = parseGmailSendEdit({
    to: args.to,
    cc: args.cc,
    bcc: args.bcc,
    subject: args.subject,
    body: args.body,
  });
  const from = args.from;
  if (!parsed || typeof from !== 'string' || !from) return null;
  const { to, cc, bcc, subject, body } = parsed;
  return {
    from: { account: from, app: 'Gmail' },
    to: addresses(to),
    subject,
    plain: body,
    ...(cc?.length ? { cc: addresses(cc) } : {}),
    ...(bcc?.length ? { bcc: addresses(bcc) } : {}),
  };
}

function editOf(next: OutgoingMessage) {
  return parseGmailSendEdit({
    to: next.to.map((item) => item.address),
    cc: next.cc?.map((item) => item.address),
    bcc: next.bcc?.map((item) => item.address),
    subject: next.subject,
    body: next.plain,
  });
}

export function reviewGmailDraft(message: OutgoingMessage, draft: Draft) {
  const check = checkDraft(message, draft);
  const next = check.message;
  const edit = editOf(next);
  const hasNames = [...next.to, ...(next.cc ?? []), ...(next.bcc ?? [])].some(
    (address) => address.name,
  );
  const invalid = Object.keys(check.errors).length > 0 || !edit || hasNames;
  return { draft, check, edit, hasNames, invalid };
}
export type GmailDraftReview = ReturnType<typeof reviewGmailDraft>;
