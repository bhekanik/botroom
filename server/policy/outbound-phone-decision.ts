import { normalizeE164, refusalForOutboundNumber } from '../voice/index.ts';
import { toolCallKey } from './call-key.ts';
import type { ToolCallRequest } from './policy-records.ts';
import type { Policy } from './policy.ts';

export function decideOutboundPhoneCall(
  policy: Policy,
  request: Pick<
    ToolCallRequest,
    | 'name'
    | 'args'
    | 'chatId'
    | 'botId'
    | 'account'
    | 'principals'
    | 'rootRunId'
    | 'trust'
    | 'requestKey'
    | 'deadline'
  >,
) {
  const {
    name,
    args,
    chatId,
    botId,
    account = 'owner',
    principals,
    rootRunId,
    trust = {},
    requestKey,
    deadline,
  } = request;
  const deny = (reason: string) => ({ decision: 'deny', reason, capabilityId: null });
  const chat = policy.store.chat(chatId);
  if (!rootRunId || chat.botId !== botId || !policy.owns?.(account, botId)) {
    return deny('Only the bot owner can approve placing an outbound phone call.');
  }
  if (trust.unattended || trust.initiative) {
    return deny('Nobody is here to approve placing an outbound phone call in an unattended run.');
  }
  const raw = (args ?? {}) as Record<string, unknown>;
  const rawNumber = typeof raw.toNumber === 'string' ? raw.toNumber : '';
  const numberRefusal = refusalForOutboundNumber(rawNumber);
  if (numberRefusal) return deny(numberRefusal);
  const toNumber = normalizeE164(rawNumber)!;
  const calleeName = typeof raw.calleeName === 'string' ? raw.calleeName.trim() : '';
  const goal = typeof raw.goal === 'string' ? raw.goal.trim() : '';
  const allowedDetails = typeof raw.allowedDetails === 'string' ? raw.allowedDetails.trim() : '';
  const canCommit = raw.canCommit === true;
  if (!goal) return deny('State the goal of the phone call before asking to dial.');

  const exact = toolCallKey(name, args);
  const previous = policy.db
    .prepare(
      `SELECT id FROM policy_cards WHERE chatId=? AND json_extract(payload,'$.tool')='phone_call_outbound'
       AND json_extract(payload,'$.rootRunId')=? AND json_extract(payload,'$.exact')=? ORDER BY created LIMIT 1`,
    )
    .get(chatId, rootRunId, exact) as { id: string } | undefined;
  if (previous) {
    const card = policy.card(previous.id)!;
    if (
      card.payload.account !== account ||
      card.payload.botId !== botId ||
      card.deadline <= Date.now() ||
      card.revision !== policy.revision
    ) {
      return deny('The outbound phone call approval changed or expired.');
    }
    if (card.status === 'approved') {
      const spent = policy.spendToolCard(chatId, rootRunId, exact);
      return spent
        ? { decision: 'allow', cardId: spent }
        : deny('That outbound phone call approval was already used.');
    }
    return card.status === 'pending'
      ? { decision: 'ask', cardId: card.id, card }
      : deny('That outbound phone call was declined, cancelled or already used.');
  }

  const targetLabel = calleeName ? `${calleeName} (${toNumber})` : toNumber;
  const commitLine = canCommit
    ? 'Authorized to book/confirm within this goal.'
    : 'Inquire only — no booking or binding commitment.';
  const detailLine = allowedDetails ? ` Allowed details: ${allowedDetails}` : '';
  const reason = `Goal: ${goal}. ${commitLine}${detailLine} Run once approves this exact call only.`;
  const crossing = {
    sink: 'net.send',
    dataClass: 'private',
    destination: targetLabel,
    grantable: false,
  };
  const payload = {
    kind: 'tool',
    tool: name,
    args: raw,
    exact,
    rootRunId,
    account,
    botId,
    principals,
    crossing,
    review: {
      words: `call ${targetLabel} — ${goal}`,
      title: `Call ${calleeName || toNumber}`,
      reason,
      destination: targetLabel,
      flagged: [],
    },
    ...policy.cardLabels({
      botId,
      requester: account,
      labels: JSON.stringify({ integrity: 'untrusted', confidentiality: 'private' }),
      untrusted: 1,
    }),
  };
  const card = policy.request({ chatId, requestKey, payload, deadline });
  return { decision: 'ask', cardId: card.id, card, reason };
}
