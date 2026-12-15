import type { GoalChoice } from './goal-cards.ts';
import { GmailSendEdit } from '../../contracts/index.ts';
import { WORKSPACE_OWNER } from '../access/index.ts';
import { ALL_BOTS } from '../trust/index.ts';
import { toolCallKey, hash, canonical } from './call-key.ts';
import { DECIDABLE_KINDS, WRITE_CARD_BYTES } from './card-limits.ts';
import { DAY_MS, grantExpiry } from './grant-expiry.ts';
import { SETTLED_BY, reviewRefusal } from './policy-card-states.ts';
import type {
  PolicyCard,
  CardDecisionInput,
  StoredCard,
  EmailEdit,
  CardPayload,
  CardOutcome,
  TaskCardPayload,
} from './policy-records.ts';
import type { Policy } from './policy.ts';
import type { PreferenceChangeInput } from '../identity/index.ts';
import type { AccessCardPayload } from './governance.ts';
import { object } from './rule-validation.ts';
import { isConnectionWrite } from './tool-sinks.ts';

function canDecideCard(kind: string, decision: unknown): boolean {
  return DECIDABLE_KINDS.includes(kind) || (kind === 'narrowing' && decision === 'deny');
}

export function decideCard(
  policy: Policy,
  input: unknown,
  account = WORKSPACE_OWNER,
): PolicyCard | null {
  object(input, [
    'id',
    'fingerprint',
    'decision',
    'remember',
    'grant',
    'expiry',
    'scope',
    'dwellMs',
    'emailEdit',
    'goal',
  ]);
  const {
    id,
    fingerprint,
    decision,
    remember = false,
    grant = false,
    expiry,
    scope,
    dwellMs,
    emailEdit,
    goal,
  } = input as CardDecisionInput;
  if (
    !['allow', 'deny'].includes(decision as string) ||
    typeof remember !== 'boolean' ||
    typeof grant !== 'boolean'
  )
    throw new Error('Choose an exact allow or deny decision.');
  if (expiry !== undefined && (!grant || typeof expiry !== 'string'))
    throw new Error('An expiry belongs to a capability grant.');
  if (scope !== undefined && (!grant || !['bot', 'account'].includes(scope as string)))
    throw new Error('A scope belongs to a capability grant.');
  if (grant && (decision !== 'allow' || remember))
    throw new Error('A capability grant must allow the reviewed action.');
  if (
    dwellMs !== undefined &&
    (!Number.isSafeInteger(dwellMs) || (dwellMs as number) < 0 || (dwellMs as number) > DAY_MS)
  )
    throw new Error('dwellMs must be whole milliseconds within a day.');
  const card = policy.db.prepare('SELECT * FROM policy_cards WHERE id=?').get(id) as
    | StoredCard
    | undefined;
  let editedEmail: EmailEdit | null = null;
  if (emailEdit !== undefined) {
    const payload = card && (JSON.parse(card.payload) as CardPayload);
    if (
      decision !== 'allow' ||
      payload?.kind !== 'tool' ||
      payload.tool !== 'gmail_send' ||
      grant ||
      remember
    )
      throw new Error('Only Send on a Gmail card accepts an edited email.');
    const result = GmailSendEdit.safeParse(emailEdit);
    if (!result.success)
      throw new Error('Check the recipients, subject and message before sending.');
    editedEmail = result.data;
  }
  if (card) {
    const payload = JSON.parse(card.payload) as CardPayload;
    if (payload.kind === 'tool' && payload.tool === 'public_research') {
      if (
        payload.account !== account ||
        !policy.owns?.(account, payload.botId) ||
        policy.store.chat(card.chatId).botId !== payload.botId
      )
        throw new Error('Only this bot owner can approve its public research brief.');
      if (remember || grant) throw new Error('A public research brief is approved once only.');
      if (toolCallKey(payload.tool, payload.args) !== payload.exact)
        throw new Error('The public research brief changed.');
    }
    if (payload.kind === 'tool' && payload.tool === 'phone_call_outbound') {
      if (
        payload.account !== account ||
        !policy.owns?.(account, payload.botId) ||
        policy.store.chat(card.chatId).botId !== payload.botId
      )
        throw new Error('Only this bot owner can approve placing an outbound phone call.');
      if (remember || grant) throw new Error('An outbound phone call is approved once only.');
      if (toolCallKey(payload.tool, payload.args) !== payload.exact)
        throw new Error('The outbound phone call request changed.');
    }
    if (payload.kind === 'tool' && isConnectionWrite(payload.tool!)) {
      if (
        payload.account !== account ||
        !policy.owns?.(account, payload.botId) ||
        policy.store.chat(card.chatId).botId !== payload.botId
      )
        throw new Error('Only the owner of this connected account can approve this change.');
      if (remember || (grant && !payload.capabilityOffer))
        throw new Error(
          'A change to a connected account is approved once only. Only an email to your own addresses takes a grant.',
        );
      if (toolCallKey(payload.tool!, payload.args) !== payload.exact)
        throw new Error('This change no longer matches its card.');
    }
    if (payload.kind === 'secret_fill') {
      if (payload.account !== account)
        throw new Error('Only the account that owns this secret can decide its use.');
      if (remember || grant)
        throw new Error('A secret fill is allowed once only. No rule or grant covers it.');
    }
    if (payload.kind === 'task') {
      if (payload.account !== account)
        throw new Error('Only the account that owns this task can decide its plan.');
      if (remember || grant)
        throw new Error('A task plan is answered as a whole. It has no rule or wider grant.');
    }
    if (goal !== undefined && (payload.kind !== 'task' || !payload.goal || decision !== 'allow'))
      throw new Error('Only Go ahead on a goal plan takes an end date and a spend limit.');
    const owner =
      payload.kind === 'job'
        ? ((
            policy.db
              .prepare('SELECT requester FROM execution_jobs WHERE id=?')
              .get(payload.jobId!) as { requester: string | null } | undefined
          )?.requester ?? WORKSPACE_OWNER)
        : payload.kind === 'tool'
          ? payload.account
          : null;
    if (grant && (!owner || owner !== account))
      throw new Error('This account cannot save this capability.');
    if (grant && !payload.capabilityOffer) throw new Error('This action has no capability offer.');
    if (payload.grantOnly === true && decision === 'allow' && !grant)
      throw new Error(
        'This computer can reach a site only through a grant. Choose how long it lasts, or don’t allow it.',
      );
  }
  if (
    card &&
    card.fingerprint === fingerprint &&
    SETTLED_BY[decision as 'allow' | 'deny'].includes(card.status)
  ) {
    const recorded = { ...card, payload: JSON.parse(card.payload) as CardPayload };
    if (recorded.payload.emailEdit || editedEmail) {
      if (
        !recorded.payload.emailEdit ||
        !editedEmail ||
        hash(canonical(recorded.payload.emailEdit)) !== hash(canonical(editedEmail))
      )
        throw new Error(
          'This email was already decided with different text. Reload to check its status.',
        );
    }
    if (grant && recorded.payload.granted !== true)
      throw new Error('A settled review cannot grant a new capability.');
    if (canDecideCard(recorded.payload.kind, decision)) return recorded;
  }
  if (reviewRefusal(card, { fingerprint, revision: policy.revision, now: Date.now() }))
    throw new Error('Review is stale, settled, expired or cancelled.');
  const payload = JSON.parse(card!.payload) as CardPayload;
  if (!canDecideCard(payload.kind, decision))
    throw new Error('This question needs its exact typed answer, not an approval decision.');
  if (payload.kind === 'knowledge' && remember)
    throw new Error('Knowledge sharing is exact review only.');
  policy.db.exec('BEGIN IMMEDIATE');
  try {
    let outcome: CardOutcome = { decision };
    if (decision === 'allow' && payload.kind === 'preference') {
      const current = policy.decide(payload.effect, payload.principals);
      if (current.decision === 'deny' || !policy.applyPreference)
        throw new Error('Preference is no longer authorized.');
      outcome = policy.applyPreference(payload.change as PreferenceChangeInput);
      policy.settleCard(id, 'apply');
    } else if (decision === 'allow' && payload.kind === 'rule') {
      const rule = policy.validate(payload.rule);
      const result = policy.save({ rule, expectedRevision: card!.revision }, false);
      outcome = { ruleId: result.savedRuleId, rule: payload.rule, applied: true };
      policy.settleCard(id, 'apply');
    } else if (decision === 'allow' && payload.kind === 'knowledge') {
      if (!policy.applyKnowledge) throw new Error('Knowledge review unavailable.');
      outcome = policy.applyKnowledge(payload, {
        id: card!.id,
        fingerprint: card!.fingerprint,
        revision: card!.revision,
        reviewedAt: Date.now(),
      });
      policy.settleCard(id, 'apply');
    } else if (decision === 'allow' && payload.kind === 'task') {
      outcome = policy.applyTaskCard(
        payload as TaskCardPayload,
        account,
        goal as GoalChoice | undefined,
        id,
      );
      policy.settleCard(id, 'apply', {
        revision: policy.revision,
        payload: JSON.stringify({
          ...payload,
          granted: true,
          capabilityIds: outcome.capabilityIds,
          grantedExpiresAt: outcome.expiresAt,
          ...(outcome.goal ? { goal: outcome.goal } : {}),
        }),
      });
    } else if (decision === 'allow' && payload.kind === 'access') {
      if (!policy.applyAccess) throw new Error('Administrative review is unavailable.');
      outcome = policy.applyAccess(payload as AccessCardPayload, card!.revision);
      policy.settleCard(id, 'apply');
    } else {
      if (grant) {
        if (policy.card(id)?.status !== 'pending' || card!.deadline <= Date.now())
          throw new Error('Capability review is no longer pending.');
        const tool = payload.kind === 'tool';
        const offer = tool
          ? policy.liveToolOffer({ ...card!, payload }, account)
          : policy.liveOffer(payload, account);
        const job = tool
          ? { botId: payload.botId }
          : (policy.db
              .prepare('SELECT botId FROM execution_jobs WHERE id=?')
              .get(payload.jobId!) as { botId: string } | undefined);
        if (expiry === undefined)
          throw Object.assign(new Error('Choose how long this grant lasts, then grant it again.'), {
            code: 'expiry_required',
            apiCode: 'expiry_required',
          });
        if (!offer.expiries.includes(expiry))
          throw new Error('Choose an expiry this grant allows.');
        const capability = policy.grantCapability({
          account,
          botId: scope === 'account' ? ALL_BOTS : job!.botId!,
          sink: offer.sink,
          scope: offer.scope,
          dataClass: offer.dataClass,
          expiresAt: grantExpiry(offer.sink, offer.dataClass, expiry),
          createdBy: account,
          cardId: id,
          fingerprint,
        });
        if (!tool)
          policy.db
            .prepare('UPDATE execution_jobs SET capabilityId=? WHERE id=?')
            .run(capability.id, payload.jobId!);
        outcome = { ...outcome, capabilityId: capability.id };
        policy.db.prepare('UPDATE policy_cards SET payload=? WHERE id=?').run(
          JSON.stringify({
            ...payload,
            remembered: true,
            granted: true,
            capabilityIds: [capability.id],
            grantedExpiresAt: capability.expiresAt,
          }),
          id,
        );
      }
      if (remember && decision === 'allow') {
        if (!payload.rememberRule)
          throw new Error('This action cannot be remembered. Native actions remain exact-only.');
        policy.save({ rule: payload.rememberRule, expectedRevision: card!.revision }, false);
        policy.db
          .prepare('UPDATE policy_cards SET payload=? WHERE id=?')
          .run(JSON.stringify({ ...payload, remembered: true }), id);
      }
      const allowed = payload.grantOnly === true ? 'applied' : 'approved';
      if (editedEmail) {
        const { connectionId, from } = payload.args!;
        const args = { connectionId, from, ...editedEmail };
        const exact = toolCallKey(payload.tool!, args);
        const collision = policy.db
          .prepare(`SELECT 1 FROM policy_cards WHERE id<>? AND chatId=? AND json_extract(payload,'$.tool')='gmail_send'
          AND json_extract(payload,'$.rootRunId')=? AND (json_extract(payload,'$.exact')=? OR json_extract(payload,'$.originalExact')=?)
          AND status IN ('pending','approved','applied','denied') LIMIT 1`)
          .get(id, card!.chatId, payload.rootRunId as string | null, exact, exact);
        if (collision)
          throw new Error('Another card already covers this email. Nothing was approved here.');
        const next = {
          ...payload,
          args,
          originalExact: payload.exact,
          exact,
          emailEdit: editedEmail,
          review: { ...payload.review, title: `Send “${editedEmail.subject}”` },
        };
        if (Buffer.byteLength(JSON.stringify(next)) > WRITE_CARD_BYTES)
          throw new Error('This email is too large to approve.');
        policy.db
          .prepare('UPDATE policy_cards SET payload=? WHERE id=?')
          .run(JSON.stringify(next), id);
      }
      policy.settleCard(
        id,
        decision === 'deny' ? 'deny' : allowed === 'applied' ? 'allow_and_spend' : 'allow',
        { revision: policy.revision },
      );
    }
    policy.db.prepare('INSERT INTO policy_outcomes VALUES (?,?)').run(id, JSON.stringify(outcome));
    if (dwellMs !== undefined) policy.recordDwell(id, dwellMs);
    policy.db.exec('COMMIT');
  } catch (error) {
    policy.db.exec('ROLLBACK');
    throw error;
  }
  policy.changed();
  return policy.card(id);
}

export function answerNarrowing(
  policy: Policy,
  {
    id,
    fingerprint,
    workspaceId,
    path,
  }: { id: string; fingerprint: unknown; workspaceId: unknown; path: unknown },
) {
  const card = policy.card(id);
  if (
    !card ||
    card.payload.kind !== 'narrowing' ||
    reviewRefusal(card, { fingerprint, revision: policy.revision, now: Date.now() })
  )
    throw new Error('Narrowing question is stale, changed or cancelled.');
  const chat = policy.store.chat(card.chatId);
  if (chat.lineage.length) throw new Error('Use the direct bot conversation for this narrowing.');
  const rule = policy.validate({
    scope: 'bot',
    botId: chat.botId,
    action: `file_${card.payload.action}`,
    decision: 'deny',
    workspaceId,
    pathPrefix: path,
  });
  policy.db.exec('BEGIN IMMEDIATE');
  try {
    const result = policy.save({ rule, expectedRevision: card.revision }, false);
    policy.settleCard(id, 'apply');
    policy.db
      .prepare('INSERT INTO policy_outcomes VALUES (?,?)')
      .run(id, JSON.stringify({ ruleId: result.savedRuleId, rule, applied: true }));
    policy.db.exec('COMMIT');
  } catch (error) {
    policy.db.exec('ROLLBACK');
    throw error;
  }
  policy.changed();
  return policy.card(id);
}
