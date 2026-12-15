import type { Mandates } from '../../work/index.ts';
import type { StopEpochs } from '../../conversation/index.ts';
import { WORKSPACE_OWNER } from '../../access/index.ts';
import { ownGrants, readAuthority } from '../../policy/index.ts';
import type { Late } from './late.ts';
import type { ConversationInput } from './conversation-options.ts';

type Extra = { stopEpochs: StopEpochs; mandates: Mandates };

export function wireConversationDelegation(before: ConversationInput, late: Late, extra: Extra) {
  const { store, policy, privacy, delegatedRuns, privateOwner, contextScope } = before;
  const { stopEpochs, mandates } = extra;
  delegatedRuns.taskGuards = {
    current: (row) => {
      try {
        const parent = store.chat(row.parentChatId),
          authority = readAuthority(row.authorityJson);
        const audience = privacy.chatAudience(parent.id);
        const grants = ownGrants(policy, row.requester, row.targetBotId);
        const goals = mandates.forRoot(row.rootRunId),
          activeGoals = goals.filter((goal) => goal.endedAt === null);
        return (
          !!authority &&
          !parent.parentId &&
          privateOwner(parent.id) === row.requester &&
          audience.size === 1 &&
          audience.has(row.requester) &&
          contextScope(parent.id) === row.scope &&
          (stopEpochs.get(parent.id) ?? 0) === row.stopEpoch &&
          privacy.ownsBot(row.requester, row.targetBotId) &&
          privacy.canSendIn(row.requester, parent.id) &&
          JSON.stringify(authority.principals) ===
            JSON.stringify([parent.botId, row.targetBotId]) &&
          authority.grants.every((id) => grants.includes(id)) &&
          !before.budgets.overallReached(row.requester) &&
          (!goals.length ||
            (activeGoals.length > 0 &&
              activeGoals.every(
                (goal) => goal.endsAt > Date.now() && !mandates.overLimit(goal),
              ))) &&
          policy.decide({ action: 'delegate', resource: row.targetBotId }, [parent.botId])
            .decision === 'allow'
        );
      } catch {
        return false;
      }
    },
    parentCurrent: (row) =>
      privateOwner(row.parentChatId) === row.requester &&
      contextScope(row.parentChatId) === row.scope &&
      (stopEpochs.get(row.parentChatId) ?? 0) === row.stopEpoch &&
      privacy.canSendIn(row.requester, row.parentChatId),
    deadline: (row) => {
      const authority = readAuthority(row.authorityJson);
      const expiry = policy
        .capabilitiesFor(row.requester, row.targetBotId)
        .filter((cap) => authority?.grants.includes(cap.id))
        .flatMap((cap) => (cap.expiresAt === null ? [] : [cap.expiresAt]));
      const goals = mandates
        .forRoot(row.rootRunId)
        .filter((goal) => goal.endedAt === null)
        .map((goal) => goal.endsAt);
      return expiry.length || goals.length ? Math.min(...expiry, ...goals) : null;
    },
  };
  policy.delegatedAuthority = (subject, rootRunId) => {
    if (!subject.chatId) return null;
    const root = typeof rootRunId === 'string' ? rootRunId : null;
    if (root && delegatedRuns.missingTask(subject.chatId, root))
      throw new Error('The original teammate task is missing. Nothing was done.');
    if (!root) {
      const run = store.latestRun(subject.chatId);
      if (run && delegatedRuns.childTask(subject.chatId, run.rootRunId))
        throw new Error('The teammate crossing lost its original request. Nothing was done.');
    }
    const task = root ? delegatedRuns.ancestorTask(subject.chatId, root) : null;
    if (!task) return null;
    const current = delegatedRuns.assertTask(task);
    if ((subject.requester ?? WORKSPACE_OWNER) !== current.requester)
      throw new Error('The teammate crossing changed its requester. Nothing was done.');
    if (!['pending', 'running'].includes(current.status))
      throw new Error('The teammate task ended before this crossing. Nothing was done.');
    return subject.botId === current.targetBotId
      ? { grants: readAuthority(current.authorityJson)?.grants ?? [] }
      : null;
  };
  policy.delegatedOpen = (rootRunId) =>
    delegatedRuns.outstanding().some((row) => {
      if (row.rootRunId !== rootRunId) return false;
      try {
        delegatedRuns.assertTask(row);
        return true;
      } catch {
        return false;
      }
    });
}
