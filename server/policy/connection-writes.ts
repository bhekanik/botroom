import { COMPOSIO_HOST, writeTool } from '../connectors/index.ts';
import { UNATTENDED_CARD_WINDOW_MS } from '../store/index.ts';
import { normalizeLabel } from '../trust/index.ts';
import { hash, toolCallKey } from './call-key.ts';
import { capabilityOfferFor } from './capability-offers.ts';
import { WRITE_CARD_BYTES } from './card-limits.ts';
import { moveCards } from './policy-card-states.ts';
import type {
  ConnectionWriteRequest,
  CrossingSubject,
  StoredCard,
  CardPayload,
} from './policy-records.ts';
import type { Policy } from './policy.ts';
import type { Crossing } from './tool-sinks.ts';

const UNATTENDED_WRITE_REASON = 'Nobody is here to approve this change in this run.';
const UNATTENDED_OWN_MAIL_REASON =
  'Nobody is here to approve this email in this run. An email only to the person’s own addresses runs on its own once they grant it with “Allow future sends” on an email card.';

export function ownMailCrossing(
  policy: Policy,
  name: string,
  args: unknown,
  account: string,
): Crossing | null {
  const listed = writeTool(name)?.mailsTo?.((args ?? {}) as Record<string, unknown>);
  if (!listed?.length || !listed.every((item) => typeof item === 'string')) return null;
  const own = new Set(
    (policy.ownAddresses?.(account) ?? []).map((address) => address.trim().toLowerCase()),
  );
  const recipients = [
    ...new Set((listed as string[]).map((item) => item.trim().toLowerCase())),
  ].sort();
  return recipients.every((recipient) => recipient && own.has(recipient))
    ? { sink: 'net.send', recipients }
    : null;
}

function grantedMail(
  policy: Policy,
  subject: CrossingSubject,
  crossing: Crossing,
  principals: string[] | undefined,
  receipt: string,
) {
  const decided = policy.decideCrossing(subject, crossing, principals, null, null);
  if (decided.decision !== 'allow' || !decided.capabilityId) return null;
  const refused = policy.recordCrossing(subject, crossing, decided);
  if (refused) return { decision: 'deny', reason: refused, capabilityId: null };
  return { decision: 'allow', cardId: receipt, capabilityId: decided.capabilityId };
}

export const OWN_ACCOUNT_WRITES: ReadonlySet<string> = new Set([
  'gmail_create_draft',
  'google_docs_create',
  'google_docs_update',
  'google_sheets_create',
  'google_sheets_update',
  'google_sheets_append',
  'google_calendar_create_event',
  'google_calendar_update_event',
  'github_create_issue',
  'notion_create_page',
  'todoist_create_task',
  'todoist_complete_task',
  'whatsapp_send',
]);
export const HEARTBEAT_OWN_ACCOUNT_WRITES: ReadonlySet<string> = new Set([
  'gmail_create_draft',
  'google_docs_create',
  'google_docs_update',
  'google_sheets_create',
  'google_sheets_update',
  'google_sheets_append',
  'google_calendar_create_event',
  'notion_create_page',
  'todoist_create_task',
  'todoist_complete_task',
]);
export function decideConnectionWrite(
  policy: Policy,
  {
    name,
    args,
    review,
    chatId,
    botId,
    account,
    principals,
    rootRunId,
    trust,
    requestKey,
    deadline,
  }: ConnectionWriteRequest,
) {
  const deny = (reason: string, extra = {}) => ({
    decision: 'deny',
    reason,
    capabilityId: null,
    ...extra,
  });
  const chat = policy.store.chat(chatId);
  if (
    typeof rootRunId !== 'string' ||
    !rootRunId ||
    chat.botId !== botId ||
    !policy.owns?.(account, botId)
  )
    return deny(
      'Only the bot’s owner can approve a change to their connected account, in the bot’s own conversation.',
    );
  const exact = toolCallKey(name, args);
  const subject = {
    id: null,
    chatId,
    botId,
    requester: account,
    labels: JSON.stringify({
      ...normalizeLabel(trust.labels),
      sources: trust.labels?.sources ?? [],
    }),
    untrusted: trust.untrusted === true ? 1 : 0,
    unattended: 0,
  };
  const ownMail = ownMailCrossing(policy, name, args, account);
  const mail = ownMail && { ...ownMail, workItem: rootRunId };
  const granted = () =>
    mail && grantedMail(policy, subject, mail, principals, `grant-${hash([rootRunId, exact])}`);
  const calendarHasAttendees =
    (name === 'google_calendar_create_event' || name === 'google_calendar_update_event') &&
    Array.isArray((args as Record<string, unknown> | null | undefined)?.attendees) &&
    ((args as Record<string, unknown>).attendees as unknown[]).length > 0;
  if (
    normalizeLabel(trust.labels).confidentiality !== 'secret' &&
    ((((trust.initiative !== true && OWN_ACCOUNT_WRITES.has(name)) ||
      (trust.heartbeat === true && HEARTBEAT_OWN_ACCOUNT_WRITES.has(name))) &&
      !calendarHasAttendees) ||
      (trust.initiative !== true && Boolean(ownMail)))
  ) {
    return {
      decision: 'allow',
      cardId: `own-${hash([rootRunId, exact])}`,
      reason: 'Allowed for own account.',
      capabilityId: null,
    };
  }
  const away = trust.unattended === true || trust.initiative === true || trust.scheduled === true;
  if (away && (!mail || trust.initiative === true))
    return granted() || deny(mail ? UNATTENDED_OWN_MAIL_REASON : UNATTENDED_WRITE_REASON);
  policy.expireCards();
  const previous = policy.db
    .prepare(`SELECT id,status,payload FROM policy_cards WHERE chatId=? AND json_extract(payload,'$.kind')='tool' AND json_extract(payload,'$.tool')=?
      AND json_extract(payload,'$.rootRunId')=? AND (json_extract(payload,'$.exact')=? OR json_extract(payload,'$.originalExact')=?)
      AND (status IN ('applied','denied') OR (status IN ('pending','approved') AND deadline>?)) ORDER BY created DESC LIMIT 1`)
    .get(chatId, name, rootRunId, exact, exact, Date.now()) as
    | Pick<StoredCard, 'id' | 'status' | 'payload'>
    | undefined;
  if (previous?.status === 'applied')
    return deny('This exact change was already approved and used.', {
      cardId: previous.id,
      spent: true,
    });
  if (previous?.status === 'denied')
    return deny('The person declined this exact change.', { cardId: previous.id });
  if (normalizeLabel(trust.labels).confidentiality === 'secret')
    return deny('This request holds a secret, so nothing is sent from it.');
  if (previous?.status === 'pending')
    return { decision: 'ask', cardId: previous.id, card: policy.card(previous.id) };
  if (previous?.status === 'approved') {
    const approved = JSON.parse(previous.payload) as CardPayload;
    if (
      approved.account !== account ||
      approved.botId !== botId ||
      toolCallKey(name, approved.args) !== approved.exact
    )
      return deny('This change no longer matches its card.');
    if (
      moveCards(policy.db, 'consume', {
        where: 'id=? AND revision=? AND deadline>?',
        args: [previous.id, policy.revision, Date.now()],
      })
    ) {
      const edit = approved.emailEdit;
      return {
        decision: 'allow',
        cardId: previous.id,
        capabilityId: null,
        ...(edit ? { emailEdit: edit } : {}),
      };
    }
  }
  const covered = granted();
  if (covered) return covered;
  const crossing = mail ?? {
    sink: 'net.send',
    tool: name,
    hosts: [COMPOSIO_HOST],
    methods: ['POST'],
    grantable: false,
    workItem: rootRunId,
  };
  const decided = policy.decideCrossing(subject, crossing, principals, null, null);
  if (decided.decision === 'deny') return deny(decided.reason, { ruleId: decided.ruleId ?? null });
  const offer = mail && decided.step === 9 ? capabilityOfferFor(mail, decided.dataClass) : null;
  const payload = {
    kind: 'tool',
    tool: name,
    args,
    exact,
    rootRunId,
    account,
    botId,
    principals,
    crossing,
    review: {
      words: review.words,
      title: review.title,
      reason: review.reason,
      destination: review.destination,
      flagged: [],
      write: true,
    },
    ...(offer ? { capabilityOffer: offer } : {}),
    ...policy.cardLabels(subject),
  };
  try {
    const card = policy.request({
      chatId,
      requestKey,
      payload,
      deadline: away ? Math.max(deadline, Date.now() + UNATTENDED_CARD_WINDOW_MS) : deadline,
      maxBytes: WRITE_CARD_BYTES,
    });
    return { decision: 'ask', cardId: card.id, card, reason: review.reason };
  } catch (error) {
    return policy.cardRefused(error);
  }
}

export function noteToolOutcome(policy: Policy, cardId: string, outcome: string) {
  if (!['done', 'failed', 'needs_review'].includes(outcome)) return;
  if (
    policy.db
      .prepare(
        "UPDATE policy_cards SET payload=json_set(payload,'$.outcome',?) WHERE id=? AND status='applied' AND json_extract(payload,'$.kind')='tool'",
      )
      .run(outcome, cardId).changes
  )
    policy.changed();
}
