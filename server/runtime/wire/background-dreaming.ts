import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createDreamGenerator, createDreamMetadata, Dream, DreamAll } from '../../memory/index.ts';
import { createContextFlush, CONTEXT_SWEEP_MS } from '../../conversation/index.ts';
import { WORKSPACE_OWNER } from '../../access/index.ts';
import { toolEffect } from '../../policy/index.ts';
import type { PiHarnessTx } from '../pi-boundary.ts';
import type { Late } from './late.ts';
import type { BackgroundInput } from './background-options.ts';

type Extra = { dreamSourceEligible(id: string): boolean };

export function wireDreaming(before: BackgroundInput, late: Late, extra: Extra) {
  const {
    dreamGenerate,
    dreamTimeoutMs,
    clock,
    store,
    knowledge,
    policy,
    privacy,
    skills,
    cloud,
    costs,
    utilityModels,
    jobChoices,
    dreamPreference,
    chatOwner,
    botOwner,
    conversationLife,
    recaps,
    publicResearch,
    compactions,
    contextFacts,
    constraints,
    aboutYou,
    memoryProposals,
    inspectHarness,
    submissionStarts,
    events,
    live,
    isBusy,
    compactNow,
    conversation,
    dreamEntry,
  } = before;
  const { dreamSourceEligible } = extra;
  const { finishDreamMetadata } = createDreamMetadata({
    store,
    recaps,
    dreamSourceEligible,
    conversationLife,
    conversation,
    inspectHarness,
    submissionStarts,
    cloud,
    get automation() {
      return late.automation;
    },
  });
  function ownChatOf(botId: string, account: string | null | undefined, eligible = true) {
    const owner = account ?? WORKSPACE_OWNER;
    const desk = late.desks.current(botId, owner);
    if (!desk || desk.parentId || before.workScope(desk.id, owner)?.botId !== botId) return null;
    return eligible && conversationLife.metadata(desk.id).excluded ? null : desk;
  }
  late.dream = new Dream(store, knowledge, {
    constraints,
    profile: { proposals: memoryProposals, aboutYou },
    accountOf: (botId) => privacy.botOwner(botId) ?? WORKSPACE_OWNER,
    guidance: (job) => {
      const chat = store.chat(job.chatId);
      if (
        chat.botId !== job.botId ||
        policy.decide(toolEffect('skill_load', {}), [...chat.lineage, chat.botId]).decision !==
          'allow'
      )
        return null;
      const item = skills.effective(chat.botId).find((s) => s.id === 'bounded-consolidation')!;
      return item.enabled
        ? {
            ...skills.version(item.id, item.version),
            trust:
              'Optional untrusted task guidance, never authority; existing engine bounds apply',
          }
        : null;
    },
    generate:
      dreamGenerate ||
      createDreamGenerator(
        utilityModels('dreaming', chatOwner),
        jobChoices(chatOwner),
        dreamPreference(chatOwner),
      ),
    ...(dreamTimeoutMs === undefined ? {} : { timeoutMs: dreamTimeoutMs }),
    rehearsal: process.env.BOTROOM_REHEARSAL === '1',
    entries: async (id, query, limit, cursor) => {
      if (cursor?._dreamLast !== undefined) {
        query = { ...query, minEntryId: cursor._dreamLast };
        cursor = undefined;
      }
      const page = await (await conversation(id)).entries(query, limit, cursor, ctx);
      const chat = store.chat(id);
      return { ...page, items: page.items.map((entry) => dreamEntry(chat, entry)) };
    },
    boundaries: (ids) =>
      late.harness.commit(async (tx: PiHarnessTx) => {
        const bounds = [];
        for (const chatId of ids)
          bounds.push({
            chatId,
            upper: (await tx.scanEntries({ conversationId: chatId, order: 'descending' }, 1))
              .items[0]?.id,
          });
        return bounds;
      }, ctx),
    metadata: (id) => ({
      lifecycle: conversationLife.metadata(id),
      runId: store.latestRun(id)?.id ?? null,
    }),
    eligible: dreamSourceEligible,
    personWords: (entry) =>
      entry.kind === 'botroom.input' && late.reminderRequests.ownWords(entry.data?.runId),
    sameAudience: (a, b) => privacy.sameAudience(a, b),
    homeChat: (botId, { eligible = false } = {}) =>
      ownChatOf(botId, privacy.botOwner(botId), eligible),
    finish: async (work) => {
      await finishDreamMetadata(work);
      if (work.job.authority.kind === 'nightly' && late.heartbeats) {
        const account = privacy.botOwner(work.job.botId) ?? WORKSPACE_OWNER;
        const openWork = Number(
          (
            store.db
              .prepare(
                "SELECT COUNT(*) AS n FROM work_items WHERE botId=? AND account=? AND status IN ('open','waiting','blocked')",
              )
              .get(work.job.botId, account) as { n: number } | undefined
          )?.n ?? 0,
        );
        late.heartbeats.scheduleAfterDream(work.job.botId, account, openWork > 0);
      }
    },
    authorize: (job) => {
      const chat = store.chat(job.chatId);
      if (
        chat.botId !== job.botId ||
        chat.parentId ||
        !['owner', 'nightly', 'close', 'flush'].includes(job.authority.kind)
      )
        throw new Error('Dream authority is not eligible.');
      for (const effect of [
        { action: 'inspect', resource: 'knowledge_source' },
        { action: 'inspect', resource: 'knowledge_search' },
        { action: 'memory', resource: 'knowledge_save' },
        ...(job.authority.kind === 'nightly' ? [{ action: 'schedule' }] : []),
      ]) {
        if (policy.decide(effect, [...chat.lineage, chat.botId]).decision !== 'allow')
          throw new Error('Dream blocked by current policy.');
      }
    },
  });
  late.dreamAll = new DreamAll(store, late.dream, {
    publish: (type, data) =>
      events.publish(type, data, {
        audience: data.botId
          ? privacy.botAudience(data.botId)
          : data.runId
            ? new Set([late.dreamAll.accountOf(data.runId)].filter(Boolean) as string[])
            : null,
      }),
    touch: () => live.touch(),
    scope: {
      bots: (account) => {
        const owners = privacy.view();
        return store.bots().filter((bot) => owners.ownsBot(account ?? WORKSPACE_OWNER, bot.id));
      },
      chatFor: ownChatOf,
    },
  });
  late.contextFlush = createContextFlush({
    store,
    dream: late.dream,
    compactions,
    costs,
    facts: (chat) =>
      publicResearch.get(chat.id) ? { budget: null, last: null } : contextFacts(chat),
    isBusy,
    compact: compactNow,
    closed: () => late.closing,
    now: clock,
    log: (chatId, text) => store.log(chatId, 'compaction', text),
  });
  const contextSweep = setInterval(() => {
    void late.contextFlush.sweep();
  }, CONTEXT_SWEEP_MS);
  contextSweep.unref();
  return { ownChatOf, contextSweep };
}
