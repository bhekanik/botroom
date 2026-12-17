import { DEFAULT_COMPACTION_POLICY } from '@earendil-works/pi-durable';
import { Constraints, createEpisodes } from '../../memory/index.ts';
import type { createWorkScope } from '../../work/index.ts';
import { createWebRead, homeFirecrawl } from '../../tools/index.ts';
import {
  Compactions,
  ContextBudgets,
  contextState,
  createJournal,
  createConversationRecord,
  createCitations,
  createSearch,
  asked,
} from '../../conversation/index.ts';
import type { StopEpochs, createChats, createChatTreeRemoval } from '../../conversation/index.ts';
import { createDesks } from '../../bots/index.ts';
import { WORKSPACE_OWNER } from '../../access/index.ts';
import { isCustomProvider } from '../../vault/index.ts';
import type { ChatRow } from '../../store/index.ts';
import type { CardDecisionInput, CardPayload } from '../../policy/index.ts';
import type { Late } from './late.ts';
import type { ConversationInput } from './conversation-options.ts';

type Extra = {
  workScope: ReturnType<typeof createWorkScope>['workScope'];
  capturedChat(
    capture: { chatId?: string; account?: string },
    refusal: string,
  ): { chatId: string; account: string };
  readonly stopEpochs: StopEpochs;
  startChat: ReturnType<typeof createChats>['startChat'];
  removeChatTree: ReturnType<typeof createChatTreeRemoval>['removeChatTree'];
};

export function wireConversationRecord(before: ConversationInput, late: Late, extra: Extra) {
  const {
    webReadOptions,
    compactionOptions,
    clock,
    store,
    knowledge,
    execution,
    policy,
    privacy,
    accountOf,
    preferences,
    scheduleRuns,
    subscriptions,
    guardedModels,
    costs,
    openrouter,
    customProviders,
  } = before;
  const { workScope, capturedChat, startChat, removeChatTree } = extra;
  const compactions = new Compactions(store, { now: clock });
  const contextBudgets = new ContextBudgets(store, { now: clock });
  const usableModelsWithWindow = (account: string) => [
    ...subscriptions.choicesOf(account),
    ...openrouter.choices(account),
    ...customProviders.choices(account),
  ];
  function contextWindowOf(account: string, resource: string) {
    const at = resource.indexOf('/');
    if (at < 1) return null;
    const [provider, id] = [resource.slice(0, at), resource.slice(at + 1)];
    const known = usableModelsWithWindow(account).find(
      (m) => m.provider === provider && m.id === id,
    )?.contextWindow;
    if (known) return known;
    if (isCustomProvider(provider)) return null;
    try {
      return guardedModels.getModel(provider, id)?.contextWindow ?? null;
    } catch {
      return null;
    }
  }
  function contextFacts(chat: ChatRow, { persist = true }: { persist?: boolean } = {}) {
    const record = compactions.latestRecorded(chat.id);
    const last = costs.lastPrompt(chat.id, record?.created ?? 0);
    const next = preferences.chatModel(chat.id).effective;
    const resource = last?.resource ?? (next ? `${next.provider}/${next.model}` : '');
    const budget = contextBudgets.forChat(
      chat.id,
      resource,
      contextWindowOf(accountOf(chat), resource),
      { ...DEFAULT_COMPACTION_POLICY, ...(compactionOptions ?? {}) },
      { persist },
    );
    return { record, last, budget };
  }
  function contextOf(chat: ChatRow) {
    const { record, last, budget } = contextFacts(chat, { persist: false });
    const state = contextState({
      budget,
      lastInput: last?.tokens ?? null,
      condensed: record && { id: record.id, entries: record.coveredCount },
    });
    return state && budget
      ? {
          ...state,
          technical: {
            contextWindow: budget.contextWindow,
            lastInputTokens: last?.tokens ?? null,
            warnAt: budget.warnAt,
            compactAt: budget.compactAt,
          },
        }
      : state;
  }
  const home = homeFirecrawl();
  const webRead = createWebRead({
    render: home ? (url, signal) => home.render(url, signal) : null,
    ...webReadOptions,
  });
  const constraints = new Constraints(store, {
    scopeOf: (chatId, account, purpose) => {
      const scope = workScope(chatId, account);
      if (
        scope &&
        purpose === 'proposal' &&
        late.dream?.homeChat(scope.botId, { eligible: true })?.id !== chatId
      )
        return null;
      return scope;
    },
    now: clock,
    assertCurrent: (capture) => {
      const { chatId, account } = capturedChat(
        capture,
        'Original constraint request stopped, changed or lost its authority. Nothing was saved.',
      );
      const run = store.latestRun(chatId);
      const chat = store.chat(chatId);
      if (
        !run ||
        run.id !== capture.runId ||
        run.status !== 'running' ||
        run.deadline <= Date.now() ||
        (extra.stopEpochs.get(chat.id) ?? 0) !== capture.stopEpoch ||
        !workScope(chat.id, account) ||
        policy.decide({ action: 'memory', resource: 'constraint' }, [...chat.lineage, chat.botId])
          .decision === 'deny'
      ) {
        throw new Error(
          'Original constraint request stopped, changed or lost its authority. Nothing was saved.',
        );
      }
    },
  });
  const journal = createJournal(store);
  const episodes = createEpisodes(store);
  const desks = createDesks({
    store,
    startChat: (...args) => startChat(...args),
    discardChat: (id) => removeChatTree(id),
    episodes,
    journal,
    owner: WORKSPACE_OWNER,
  });
  const record = createConversationRecord({
    store,
    journal,
    episodes,
    taskDelivery: (chatId) => scheduleRuns.forTask(chatId)?.deliveryChatId,
  });
  const citations = createCitations({ store, compactions });
  const search = createSearch({ store, knowledge, compactions, privacy });
  search.reindexStale();
  const recording = <Written>(chatId: string, write: () => Written) => {
    try {
      return write();
    } catch (error) {
      store.log(chatId, 'journal', `Journal write failed: ${(error as Error).message}`);
      return null;
    }
  };
  const executionDecide = execution.decideApproval.bind(execution);
  execution.decideApproval = (input) => {
    const before = execution.approval(input?.id);
    const approval = executionDecide(input);
    if (before?.status === 'pending' && ['approved', 'denied'].includes(approval?.status)) {
      const job = execution.job(approval.jobId);
      const desk = job && record.deskOf(job.chatId);
      if (desk)
        recording(desk, () =>
          record.decision(desk, {
            id: approval.id,
            kind: 'native',
            decision: approval.decision,
            account: job.requester ?? WORKSPACE_OWNER,
            runId: execution.runOfJob!(job),
            summary: asked(
              approval.review?.command ??
                approval.payload?.details?.command ??
                `${approval.payload?.engine ?? 'native'} ${approval.payload?.kind ?? 'action'}`,
            ),
          }),
        );
    }
    return approval;
  };
  const policyDecide = policy.decideCard.bind(policy);
  policy.decideCard = (input: CardDecisionInput, account) => {
    const before = policy.card(input?.id);
    const card = policyDecide(input, account);
    if (before?.status === 'pending' && card && card.status !== 'pending') {
      const payload: Partial<CardPayload> = card.payload ?? {};
      const what =
        payload.kind === 'job'
          ? (payload.input?.command ?? payload.effect?.action)
          : payload.kind === 'tool'
            ? `${payload.tool}${payload.crossing?.hosts?.[0] ? ` to ${payload.crossing.hosts[0]}` : ''}`
            : payload.kind === 'secret_fill'
              ? 'Filling a saved secret'
              : payload.kind;
      const desk = record.deskOf(card.chatId);
      if (desk)
        recording(desk, () =>
          record.decision(desk, {
            id: card.id,
            kind: 'policy',
            decision: input.decision,
            account: account ?? WORKSPACE_OWNER,
            runId:
              payload.rootRunId ??
              (payload.jobId
                ? execution.runOfJob!(
                    execution.job(payload.jobId) ?? { chatId: card.chatId, created: Date.now() },
                  )
                : null),
            summary: asked(what, payload.review?.reason),
          }),
        );
    }
    return card;
  };
  return {
    compactions,
    contextFacts,
    contextOf,
    webRead,
    constraints,
    journal,
    episodes,
    desks,
    record,
    citations,
    search,
    recording,
  };
}
