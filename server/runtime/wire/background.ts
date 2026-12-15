import type { BackgroundInput } from './background-options.ts';
import { wireDoctor } from './background-doctor.ts';
import { wireDreaming } from './background-dreaming.ts';
import { wireAttention } from './background-attention.ts';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { migrateKnowledgeSources } from '../../memory/index.ts';
import { createGroupRunner, createGroupCloser, createGroupSweeps } from '../../groups/index.ts';
import { SECRET_IN_MESSAGE } from './secret-refusal.ts';
import type { Late } from './late.ts';

export async function wireBackground(before: BackgroundInput, late: Late) {
  const {
    store,
    knowledge,
    piStorage,
    policy,
    requesters,
    privacy,
    groups,
    connectors,
    vault,
    conversationLife,
    activeTools,
    events,
    stopTree,
    pauseSchedulesOf,
    createChat,
    conversation,
    monitor,
    submit,
    retryView,
  } = before;
  const { doctor, connectorChecks } = wireDoctor(before, late, { dreamSourceEligible });
  try {
    const mapped = await migrateKnowledgeSources({
      store,
      knowledge,
      entryOf: async (chatId, entryId) =>
        (await piStorage.entry(chatId, entryId, ctx))?.entry ?? null,
    });
    if (mapped.mapped)
      store.log(null, 'knowledge', `Mapped ${mapped.mapped} note sources to journal entries.`);
    const unresolved = `${mapped.unresolvable.length} note sources name no journal entry and keep their old identity.`;
    if (
      mapped.unresolvable.length &&
      !store.db
        .prepare("SELECT 1 FROM activity WHERE kind='knowledge' AND text=? LIMIT 1")
        .get(unresolved)
    )
      store.log(null, 'knowledge', unresolved);
  } catch (error) {
    store.log(
      null,
      'knowledge',
      `Mapping note sources to journal entries did not finish: ${(error as Error).message}`,
    );
  }
  const { ownChatOf, contextSweep } = wireDreaming(before, late, { dreamSourceEligible });
  function dreamSourceEligible(id: string) {
    const source = store.chat(id),
      principals = [...source.lineage, source.botId];
    return (
      !conversationLife.metadata(id).excluded &&
      [
        { action: 'inspect', resource: 'knowledge_source' },
        { action: 'memory', resource: 'knowledge_save' },
      ].every((effect) => policy.decide(effect, principals).decision === 'allow')
    );
  }
  const { quietRules, attention } = wireAttention(before, late, { ownChatOf });
  late.groupRunner = createGroupRunner({
    retryView: (chatId, account) => retryView(store.chat(chatId), account),
    store,
    groups,
    privacy,
    requesters,
    submit,
    createChat,
    stopTree,
    monitor,
    activeTools,
    pauseSchedules: (account, chatIds) => pauseSchedulesOf(account, chatIds, 'they left the group'),
    leaksSecret: (account, content) => vault.leaks(account, content),
    secretRefusal: SECRET_IN_MESSAGE,
    publish: (type, data, audience) => events.publish(type, data, { audience }),
    pending: () => attention.pending(),
    names: () => late.people(),
  });
  const groupCloser = createGroupCloser({
    store,
    groups,
    dream: late.dream,
    conversationLife,
    pending: () => attention.pending(),
    publish: (type, data, audience) => events.publish(type, data, { audience }),
    log: (message) => store.log(null, 'groups', message),
  });
  const { groupSweep, firstGroupSweep } = createGroupSweeps({ groupCloser, store });
  for (const group of store.db
    .prepare("SELECT DISTINCT groupId FROM group_queue WHERE status='queued'")
    .all() as { groupId: string }[])
    void late.groupRunner.drain(group.groupId);
  return {
    groupRunner: late.groupRunner,
    doctor,
    connectorChecks,
    contextSweep,
    quietRules,
    attention,
    groupCloser,
    groupSweep,
    firstGroupSweep,
  };
}

export type BackgroundStage = Awaited<ReturnType<typeof wireBackground>>;
