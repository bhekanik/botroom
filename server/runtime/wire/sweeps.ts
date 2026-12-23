import { ATTENTION_FIRST_SWEEP_MS } from '../../notifications/index.ts';
import { hasConcreteConstraintObject } from '../../memory/index.ts';
import { sweepTrustRetention, SWEEP_MS as TRUST_RETENTION_SWEEP_MS } from '../../trust/index.ts';
import { settleUnneededCards } from '../../policy/index.ts';
import { sweepJournal } from '../../store/index.ts';
import type { Late } from './late.ts';
import type { StoresStage } from './stores.ts';
import type { AdmissionStage } from './admission.ts';
import type { BackgroundStage } from './background.ts';
import type { ConversationStage } from './conversation.ts';
import type { ProvidersStage } from './providers.ts';

const OPEN_CARD_CHECK_MS = 60_000;

type Before = Pick<
  StoresStage,
  'store' | 'policy' | 'pages' | 'memoryProposals' | 'skillProposals'
> &
  Pick<AdmissionStage, 'advanceFollowThroughs' | 'deliverHelperResults' | 'trustOfRoot'> &
  Pick<BackgroundStage, 'attention'> &
  Pick<
    ConversationStage,
    'constraints' | 'goalRuns' | 'workControls' | 'compactions' | 'settleCompactions'
  > &
  Pick<ProvidersStage, 'appConnections' | 'subscriptionReconnects' | 'whatsapp'>;

export function wireSweeps(before: Before, late: Late) {
  const {
    store,
    policy,
    pages,
    memoryProposals,
    skillProposals,
    constraints,
    advanceFollowThroughs,
    deliverHelperResults,
    trustOfRoot,
    attention,
    goalRuns,
    appConnections,
    subscriptionReconnects,
  } = before;
  try {
    appConnections.reconcileReconnects();
  } catch (error) {
    store.log(
      null,
      'error',
      `App connections to sign in again: ${String((error as Error).message).slice(0, 300)}`,
    );
  }
  try {
    subscriptionReconnects.reconcile();
  } catch (error) {
    store.log(
      null,
      'error',
      `ChatGPT sign-ins to renew: ${String((error as Error).message).slice(0, 300)}`,
    );
  }
  const sweepTrust = () => {
    try {
      return sweepTrustRetention(store.db, { log: (text) => store.log(null, 'retention', text) });
    } catch (error) {
      store.log(
        null,
        'error',
        `Trust retention: ${String((error as Error).message).slice(0, 300)}`,
      );
      return null;
    }
  };
  const sweepAttention = () => {
    try {
      return attention.expire();
    } catch (error) {
      store.log(
        null,
        'error',
        `Attention retention: ${String((error as Error).message).slice(0, 300)}`,
      );
      return null;
    }
  };
  const sweepProposals = () => {
    try {
      return memoryProposals.expire();
    } catch (error) {
      store.log(
        null,
        'error',
        `Proposal retention: ${String((error as Error).message).slice(0, 300)}`,
      );
      return null;
    }
  };
  const sweepSkillProposals = () => {
    try {
      return skillProposals.expire();
    } catch (error) {
      store.log(
        null,
        'error',
        `Skill draft retention: ${String((error as Error).message).slice(0, 300)}`,
      );
      return null;
    }
  };
  const sweepConstraintProposals = () => {
    try {
      return constraints.expire(hasConcreteConstraintObject);
    } catch (error) {
      store.log(
        null,
        'error',
        `Constraint proposal retention: ${String((error as Error).message).slice(0, 300)}`,
      );
      return null;
    }
  };
  const sweepConversationRequests = () => {
    try {
      return late.conversationRequests.expire();
    } catch (error) {
      store.log(
        null,
        'error',
        `Conversation question retention: ${String((error as Error).message).slice(0, 300)}`,
      );
      return null;
    }
  };
  const sweepJournalRetention = () => {
    try {
      return sweepJournal(store.db, { log: (text) => store.log(null, 'retention', text) });
    } catch (error) {
      store.log(
        null,
        'error',
        `Journal retention: ${String((error as Error).message).slice(0, 300)}`,
      );
      return null;
    }
  };
  const sweepWhatsAppRetention = () => {
    try {
      return before.whatsapp?.pruneMessages() ?? 0;
    } catch (error) {
      store.log(
        null,
        'error',
        `WhatsApp message retention: ${String((error as Error).message).slice(0, 300)}`,
      );
      return null;
    }
  };
  const sweepRetention = () => ({
    trust: sweepTrust(),
    attention: sweepAttention(),
    proposals: sweepProposals(),
    skillProposals: sweepSkillProposals(),
    constraintProposals: sweepConstraintProposals(),
    conversationRequests: sweepConversationRequests(),
    journal: sweepJournalRetention(),
    whatsapp: sweepWhatsAppRetention(),
  });
  const trustSweep = setInterval(sweepRetention, TRUST_RETENTION_SWEEP_MS);
  trustSweep.unref();
  const firstAttentionSweep = setTimeout(sweepAttention, ATTENTION_FIRST_SWEEP_MS);
  firstAttentionSweep.unref();
  let settlingCompactions = false;
  const sweepCompactions = async () => {
    if (late.closing || settlingCompactions) return;
    settlingCompactions = true;
    try {
      const pending = before.compactions.pendingChats();
      if (!pending.size) return;
      for (const { id } of store.chats()) {
        if (late.closing) return;
        const piId = Number(id);
        if (pending.has(id) || (Number.isSafeInteger(piId) && pending.has(String(piId))))
          await before.settleCompactions(id).catch(() => {});
      }
    } finally {
      settlingCompactions = false;
    }
  };
  const followThroughSweep = setInterval(() => {
    if (!late.closing) void before.workControls.recover().catch(() => {});
    void advanceFollowThroughs().catch((error) => {
      if (!late.closing)
        store.log(null, 'error', `Unfinished work could not continue: ${(error as Error).message}`);
    });
    void deliverHelperResults();
    void sweepCompactions().catch((error: Error) =>
      store.log(null, 'error', `Compaction settlement: ${error.message}`),
    );
  }, 1000);
  followThroughSweep.unref();
  const taskSweep = setInterval(() => {
    try {
      store.expireRuns();
    } catch (error) {
      store.log(
        null,
        'error',
        `Run expiry: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    try {
      policy.expireCards();
      policy.endIdleTasks();
    } catch {
      store.log(
        null,
        'policy',
        'Ending the capabilities of finished tasks didn’t finish; it will try again.',
      );
    }
  }, 60_000);
  taskSweep.unref();
  const goalSweep = setInterval(() => {
    try {
      goalRuns.sweep();
    } catch (error) {
      store.log(null, 'error', `Goal sweep: ${String((error as Error).message).slice(0, 300)}`);
    }
  }, 60_000);
  goalSweep.unref();
  const startedAt = Date.now();
  const openCardCheck = setTimeout(() => {
    try {
      const settled = settleUnneededCards(policy, {
        createdBefore: startedAt,
        trustOf: trustOfRoot,
      });
      if (settled.length)
        store.log(null, 'policy', `${settled.length} open approvals are no longer needed.`);
    } catch (error) {
      store.log(null, 'error', `Open approvals: ${String((error as Error).message).slice(0, 300)}`);
    }
    sweepConstraintProposals();
    sweepConversationRequests();
  }, OPEN_CARD_CHECK_MS);
  openCardCheck.unref();
  const firstTrustSweep = setTimeout(sweepTrust, 60_000);
  firstTrustSweep.unref();
  const sweepPages = () =>
    pages
      .sweep()
      .catch((error) =>
        store.log(null, 'error', `Pages sweep: ${String((error as Error).message).slice(0, 300)}`),
      );
  const pagesSweep = setInterval(() => {
    void sweepPages();
  }, 3600_000);
  pagesSweep.unref();
  const firstPagesSweep = setTimeout(() => {
    void sweepPages();
  }, 30_000);
  firstPagesSweep.unref();
  return {
    sweepTrust,
    sweepRetention,
    trustSweep,
    firstAttentionSweep,
    followThroughSweep,
    taskSweep,
    goalSweep,
    openCardCheck,
    firstTrustSweep,
    pagesSweep,
    firstPagesSweep,
  };
}

export type SweepsStage = ReturnType<typeof wireSweeps>;
