import { createTrustApplication } from './trust.ts';
import type { TrustDependencies } from './trust.ts';
import { createGuards, denied, notFound } from './application-guards.ts';
import type { GuardRuntime } from './application-guards.ts';
import { WORKSPACE_OWNER } from '../access/index.ts';
import { unneededQuestions } from '../conversation/index.ts';
import { policyForAudience } from '../policy/index.ts';
import { ALL_BOTS } from '../trust/index.ts';
import { createTrustViews } from '../policy/index.ts';
import type { AccessReviews, Effect, Policy, PolicySnapshot } from '../policy/index.ts';
import { actionView } from '../computers/index.ts';
import type { Cloud } from '../computers/index.ts';
import type { Execution } from '../execution/index.ts';
import type { Pages } from '../pages/index.ts';
import type { Principal, Privacy } from '../access/index.ts';
import type { Store } from '../store/index.ts';
import type { StandingActions } from '../work/index.ts';

type TrustRuntime = GuardRuntime & {
  store: Pick<Store, 'chat' | 'bot' | 'bots' | 'db'>;
  policy: Pick<
    Policy,
    | 'decide'
    | 'grantCapability'
    | 'revokeCapability'
    | 'save'
    | 'revoke'
    | 'setAutoReview'
    | 'decideCard'
    | 'answerNarrowing'
    | 'rules'
    | 'card'
    | 'capabilitiesFor'
    | 'egressAudit'
  >;
  execution?: Pick<Execution, 'access' | 'job' | 'workers'> | null;
  pages?: Pick<Pages, 'auditFor'> | null;
  cloud?: Pick<Cloud, 'actionsCrossing'> | null;
  accessReviews: Pick<AccessReviews, 'revoke'>;
  standing: { actions: Pick<StandingActions, 'forAccount' | 'undoable'> };
};
type CardChat = { chatId: string };

export function createTrustApplications({
  runtime,
  privacy,
  assertPrincipal,
}: {
  runtime: TrustRuntime;
  privacy: Privacy;
  assertPrincipal: TrustDependencies['assertPrincipal'];
}) {
  const guards = createGuards({ runtime, privacy });
  const views = createTrustViews({ runtime, privacy });
  const { lineage } = guards;
  const isOwner = (principal: Principal) => principal.account === WORKSPACE_OWNER;
  const ownsBot = (principal: Principal, botId: unknown) => {
    if (typeof botId !== 'string' || !botId) return false;
    let bot;
    try {
      bot = runtime.store.bot(botId);
    } catch {
      return false;
    }
    return privacy.ownsBot(principal.account, bot.id);
  };
  const computerOwner = (workerId: string) => runtime.execution?.access.account(workerId);
  const forAudience =
    (principal: Principal) =>
    <View extends PolicySnapshot>(snapshot: View) =>
      policyForAudience(
        snapshot,
        (test) => test(principal.account),
        (id) => privacy.canSeeBot(principal.account, id),
      );
  const cardRow = (id: string) =>
    runtime.store.db.prepare('SELECT chatId FROM policy_cards WHERE id=?').get(id) as
      | CardChat
      | undefined;
  const seeCard = (principal: Principal, id: string) => {
    const row = cardRow(id);
    if (!row || !privacy.canSeeChat(principal.account, row.chatId)) throw notFound('Card');
  };

  const ledger = (account: string) => {
    const view = views.ledger(account);
    return {
      ...view,
      metrics: {
        ...view.metrics,
        unneededQuestions: unneededQuestions(runtime.store.db, {
          account,
          canSeeBot: (botId) => privacy.canSeeBot(account, botId),
        }),
      },
    };
  };

  return createTrustApplication({
    assertPrincipal,
    readTrust: (principal) => ({
      capabilities: views.capabilities(principal.account),
      ...ledger(principal.account),
      standing: runtime.standing.actions
        .forAccount(principal.account)
        .filter((record) => privacy.canSeeBot(principal.account, record.botId))
        .map((record) => ({
          id: record.id,
          watchId: record.watchId,
          botId: record.botId,
          tool: record.tool,
          words: record.words,
          undoable: runtime.standing.actions.undoable(record),
          undoneAt: record.undoneAt,
          created: record.created,
        })),
      pageAudit:
        runtime.pages?.auditFor(principal.account, {
          canSeeBot: (botId) => privacy.canSeeBot(principal.account, botId),
        }) ?? [],
      computerActions: (
        runtime.cloud?.actionsCrossing(
          principal.account,
          runtime.store.bots().map((bot) => bot.id),
        ) ?? []
      ).map(actionView),
    }),
    readComputers: (principal) => views.status(principal.account),
    grantCapability: (principal, input) =>
      runtime.policy.grantCapability({
        ...input,
        account: principal.account,
        createdBy: principal.account,
      }),
    revokeCapability: (principal, id) => {
      runtime.policy.revokeCapability({ id, account: principal.account });
      return { capabilities: views.capabilities(principal.account) };
    },
    saveRule: (principal, input) => forAudience(principal)(runtime.policy.save(input)),
    revokeRule: (principal, input) => forAudience(principal)(runtime.policy.revoke(input)),
    setAutoReview: (principal, input) =>
      forAudience(principal)(runtime.policy.setAutoReview(input)),
    testEffect: (_principal, { botId, chatId, effect }) => {
      const bot = runtime.store.bot(botId);
      const chat = chatId ? runtime.store.chat(chatId) : null;
      return runtime.policy.decide(effect as Effect, chat ? lineage(chat) : [bot.id]);
    },
    decideCard: (principal, input) => runtime.policy.decideCard(input, principal.account),
    narrowCard: (_principal, input) => runtime.policy.answerNarrowing(input),
    revokeAccessGrant: (_principal, input) => runtime.accessReviews.revoke(input),
    mayGrant: (principal, botId) => {
      if (!ownsBot(principal, botId)) throw denied('Only this bot’s owner can grant a capability.');
    },
    mayRevokeCapability: (principal, id) => {
      const capability = runtime.store.db
        .prepare('SELECT account,botId FROM capabilities WHERE id=?')
        .get(id) as { account: string; botId: string } | undefined;
      if (!capability) throw notFound('Capability');
      const everyBot = capability.botId === ALL_BOTS;
      if (
        capability.account !== principal.account ||
        (!everyBot && !ownsBot(principal, capability.botId))
      )
        throw denied('Only this capability’s owner can revoke it.');
    },
    mayChangeRule: (principal, { rule, ruleId }) => {
      const existing =
        typeof ruleId === 'string'
          ? runtime.policy?.rules().find((row) => row.id === ruleId)?.rule
          : undefined;
      if (typeof rule?.botId === 'string') guards.seeBot(principal, rule.botId);
      if (typeof existing?.botId === 'string') guards.seeBot(principal, existing.botId);
      if (isOwner(principal)) return;
      if ([rule, existing].some((touched) => touched && !ownsBot(principal, touched.botId)))
        throw denied(
          'Only the workspace owner can change rules for every bot or for bots you don’t own.',
        );
      if (
        (rule?.action === 'computer_run' && !rule.hosts) ||
        (existing?.action === 'computer_run' && !existing.hosts)
      )
        throw denied('Only the workspace owner can change command rules.');
    },
    ownerOnly: (principal, what) => {
      if (!isOwner(principal)) throw denied(`Only the workspace owner can ${what}.`);
    },
    mayDecideCard: (principal, id, input) => {
      if (!cardRow(id)) throw notFound('Card');
      const payload = runtime.policy?.card(id)?.payload;
      if (
        payload?.kind === 'job' &&
        (runtime.execution?.job(payload.jobId)?.requester ?? WORKSPACE_OWNER) !== principal.account
      )
        throw denied('Only the account that added this computer can decide its actions.');
      if (
        !isOwner(principal) &&
        input.remember === true &&
        payload?.kind === 'job' &&
        payload.input?.kind === 'shell'
      )
        throw denied('Only the workspace owner can save command rules.');
      if (
        payload?.kind === 'access' &&
        payload.access?.kind === 'worker_file' &&
        computerOwner(payload.access.workerId) !== principal.account
      )
        throw denied('Only the account that added this computer can change its access.');
      const prefChange =
        payload?.kind === 'preference'
          ? (payload.change as { botId?: unknown; setting?: unknown } | undefined)
          : undefined;
      if (
        typeof prefChange?.botId === 'string' &&
        (prefChange.setting === 'responsibility' || prefChange.setting === 'model') &&
        !ownsBot(principal, prefChange.botId)
      )
        throw denied('Only this bot’s owner can approve changes to it.');
      seeCard(principal, id);
    },
    mayNarrowCard: seeCard,
    seeBot: guards.seeBot,
    seeChat: (principal, chatId) => {
      guards.chatOf(principal, chatId);
    },
    ownsComputer: (principal, workerId) => {
      if (computerOwner(workerId) !== principal.account)
        throw denied('Only the account that added this computer can change it.');
    },
    effect: (action, { chatId, botId }) =>
      guards.effect(
        action,
        undefined,
        chatId ? lineage(runtime.store.chat(chatId)) : [botId ?? 'owner'],
      ),
  });
}
