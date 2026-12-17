import { WORKSPACE_OWNER, ApplicationFailure } from '../access/index.ts';
import { annotateFailures, orchestratorEligibility, type Tier } from '../models/index.ts';
import {
  annotateJournal,
  annotateQuietReplies,
  annotateLinks,
  windowView,
} from '../conversation/index.ts';
import { filterSnapshot } from './privacy-routes.ts';
import type { SnapshotRuntime, StateSnapshot } from './privacy-routes.ts';
import type { BotRosterPreferences, Desks } from '../bots/index.ts';
import type { PiEntry, ResultLinks } from '../conversation/index.ts';
import type { Doctor } from '../doctor/index.ts';
import type { Execution } from '../execution/index.ts';
import type { Groups, createGroupCloser } from '../groups/index.ts';
import type { ViewSettings } from '../identity/index.ts';
import type { Access, Principal, Privacy } from '../access/index.ts';
import type { AboutYou, Recaps } from '../memory/index.ts';
import { rosterSignals } from '../bots/index.ts';
import type { AttentionItem } from '../notifications/index.ts';
import type {
  CustomProviders,
  OpenRouter,
  SubscriptionAccounts,
  createModelRouting,
} from '../models/index.ts';
import type { Costs } from '../spend/index.ts';
import type { Store } from '../store/index.ts';
import { createStopRetries } from './stop-retry.ts';
import type { CredentialRequests, Vault } from '../vault/index.ts';
import type { ConversationGoals, ReminderRequests, WorkItems, WorkWatches } from '../work/index.ts';

type Row<Known> = Known & Record<string, unknown>;
type Entries = PiEntry[];
type FailureEntries = Parameters<typeof annotateFailures>[0];
type AttentionAnswer = Row<{
  items?: AttentionItem[];
  count?: number;
  received?: unknown[];
  unread?: unknown[];
}>;
type WorkspaceSnapshot = StateSnapshot & {
  chats?: Row<{ id: string; botId: string; groupId?: string | null }>[] | null;
  view?: Row<{ entries?: Entries; window?: { firstId?: unknown } | null }> | null;
  models?: Row<{ provider: string; id: string }>[] | null;
  workers?: Row<{ account?: string | null }>[] | null;
  attention?: AttentionAnswer;
  credentialRequests?: Row<object>[];
};
export type ReaderRuntime = SnapshotRuntime & {
  store: Store;
  stopWorkSuperseded?: Parameters<typeof createStopRetries>[1];
  snapshot: (
    chatId: string | null,
    account: string,
    options?: { view?: boolean },
  ) => Promise<WorkspaceSnapshot>;
  chatSnapshot?: (
    chatId: string,
    account: string,
    options?: { view?: boolean },
  ) => Promise<WorkspaceSnapshot>;
  groups?: Pick<Groups, 'groupOfChat' | 'listFor' | 'people' | 'bots' | 'unread'> | null;
  groupCloser?: Pick<ReturnType<typeof createGroupCloser>, 'closing'> | null;
  resultLinks?: Pick<ResultLinks, 'removals'> | null;
  quietCards: (chatId: string) => Parameters<typeof annotateQuietReplies>[1];
  quietRules?: ((chatId: string) => Parameters<typeof annotateQuietReplies>[2]) | null;
  subscriptions?:
    | (Pick<SubscriptionAccounts, 'choicesOf'> &
        Partial<Pick<SubscriptionAccounts, 'refreshIfStale'>>)
    | null;
  openrouter?: Pick<OpenRouter, 'catalog' | 'capReached' | 'choices'> | null;
  modelFallback?: Pick<ReturnType<typeof createModelRouting>['modelFallback'], 'snapshot'> | null;
  doctor?: Pick<Doctor, 'settings' | 'glance'> | null;
  customProviders?: Pick<CustomProviders, 'choices'> | null;
  backgroundModelView?: ((account: string) => unknown) | null;
  execution?: { access: Pick<Execution['access'], 'account' | 'audit'> } | null;
  attention?: object | null;
  credentialRequests?: Pick<CredentialRequests, 'list'> | null;
  taskThreadsOf?: ((chatId: string) => string[]) | null;
  vault: Pick<Vault, 'list'>;
  costs?: Pick<Costs, 'chatRuns'> | null;
  reminderRequests?: Pick<ReminderRequests, 'tokenRuns'> | null;
  viewSettings?: Pick<ViewSettings, 'view'> | null;
  aboutYou?: Pick<AboutYou, 'applies' | 'savedIn'> | null;
  recaps?: Pick<Recaps, 'shown'> | null;
  conversationGoals?: Pick<ConversationGoals, 'forChat'> | null;
  workItems?: (Pick<WorkItems, 'forChat'> & Partial<Pick<WorkItems, 'forPanel'>>) | null;
  workControls?: { canControl(account: string, id: string): boolean } | null;
  watches?: Pick<WorkWatches, 'attach'> | null;
  goalRuns?: { attach<Item extends { id: string }>(items: Item[]): Item[] } | null;
  workEndings?: { attach<Item extends { id: string }>(items: Item[]): Item[] } | null;
  botRoster?: Pick<BotRosterPreferences, 'project'> | null;
  desks?: Pick<Desks, 'audienceOf'> | null;
  calls?: {
    accountCallsOn(account: string): boolean;
    botCallsOn(account: string, botId: string): boolean;
  } | null;
  voice?: {
    botVoice(account: string, botId: string): string | null;
  } | null;
  starterBotSeeded?: (account: string) => boolean;
};
export type ReaderPrivacy = Privacy;
type Listed<Field extends 'bots' | 'chats'> = NonNullable<WorkspaceSnapshot[Field]>;
type NameOf = (key: string | null) => string | null;
export type ReaderDependencies = {
  accountAttention: (
    account: string,
    accountId: string,
    chatId: string | null,
    firstId: unknown,
  ) => Promise<AttentionAnswer>;
  chatAttention?: (
    account: string,
    accountId: string,
    chatId: string,
    firstId: unknown,
  ) => Promise<AttentionAnswer>;
  withMedia: (entries: Entries, allEntries: Entries | undefined) => Entries;
  isStopInFlight?: (account: string, operationId: string, runId?: string) => boolean;
};
type LastMessage = { id: number; author: string; kind: string; body: string };

function groupList(runtime: ReaderRuntime, account: string, nameOf: NameOf) {
  const groups = runtime.groups!;
  return groups.listFor(account).map((group) => {
    const last = runtime.store.db
      .prepare(
        'SELECT id, author, kind, body FROM group_messages WHERE groupId=? ORDER BY id DESC LIMIT 1',
      )
      .get(group.id) as LastMessage | undefined;
    const preview = !last
      ? ''
      : last.kind === 'system'
        ? last.body
        : `${last.author === account ? 'You' : (nameOf(last.author) ?? 'Someone')}: ${last.body}`;
    return {
      id: group.id,
      name: group.name,
      owner: nameOf(group.owner),
      mine: group.owner === account,
      persistent: group.persistent === 1,
      archived: group.archivedAt !== null,
      archivedAt: group.archivedAt,
      created: group.created,
      lastActivity: group.lastActivity,
      revision: group.revision,
      people: groups
        .people(group.id)
        .map((key) => ({ key, name: nameOf(key), you: key === account })),
      bots: groups.bots(group.id),
      preview: preview.slice(0, 140),
      unread: groups.unread(group, account),
      lastMessageId: last?.id ?? 0,
      botReplyAt: group.botReplyAt ?? null,
      closing: runtime.groupCloser?.closing(group) ?? null,
      closeError: group.closeError ?? null,
    };
  });
}

export function createWorkspaceReader({
  runtime,
  privacy,
  access,
  accountAttention,
  chatAttention,
  withMedia,
  isStopInFlight,
}: {
  runtime: ReaderRuntime;
  privacy?: ReaderPrivacy | null;
  access?: Pick<Access, 'people'> | null;
} & ReaderDependencies) {
  const stopRetries = runtime.store?.db
    ? createStopRetries(runtime.store.db, runtime.stopWorkSuperseded, isStopInFlight)
    : null;
  return async function readWorkspace(
    principal: Principal,
    {
      chat: selected = null,
      transcript = null,
      scope = null,
    }: { chat?: string | null; transcript?: 'none' | null; scope?: 'chat' | null } = {},
  ) {
    const account = principal.account;
    const chatOnly = scope === 'chat' && selected !== null;
    const assertVisible = () => {
      if (selected !== null && privacy && !privacy.canSeeChat(account, selected))
        throw new ApplicationFailure('not_found', 'Chat not found.');
    };
    assertVisible();
    if (!chatOnly && runtime.subscriptions?.refreshIfStale) {
      try {
        await runtime.subscriptions.refreshIfStale(account);
      } catch {}
    }
    const snapshot =
      chatOnly && runtime.chatSnapshot
        ? await runtime.chatSnapshot(selected, account, { view: transcript !== 'none' })
        : await runtime.snapshot(selected, account, { view: transcript !== 'none' });
    if (privacy)
      filterSnapshot(snapshot, runtime, privacy, account, selected, {
        scope: chatOnly ? 'chat' : null,
      });
    if (!chatOnly && stopRetries && Array.isArray(snapshot.chats)) {
      const retryOf = stopRetries(account);
      snapshot.chats = snapshot.chats.map((chat) => ({
        ...chat,
        stopRetry: retryOf(
          chat.id,
          typeof chat.lastRunId === 'string' ? chat.lastRunId : null,
          typeof chat.runStarted === 'number' ? chat.runStarted : undefined,
        ),
      }));
    }
    const allEntries = snapshot.view?.entries;
    snapshot.view = transcript === 'none' ? null : windowView(snapshot.view);
    if (snapshot.view?.entries)
      snapshot.view = {
        ...snapshot.view,
        entries: withMedia(
          annotateQuietReplies(
            annotateLinks(
              annotateJournal(
                runtime.store,
                selected as string,
                annotateFailures(snapshot.view.entries as FailureEntries) as Entries,
              ),
              runtime.resultLinks?.removals(selected as string),
            ),
            runtime.quietCards(selected as string),
            runtime.quietRules?.(selected as string),
          ),
          allEntries,
        ),
      };
    let groups: ReturnType<typeof groupList> | null = null;
    if (!chatOnly) {
      snapshot.viewer = {
        owner: account === WORKSPACE_OWNER,
        ownerName:
          (access?.people ? access.people() : []).find((person) => person.key === WORKSPACE_OWNER)
            ?.name ?? null,
      };
      if (runtime.subscriptions?.choicesOf && Array.isArray(snapshot.models)) {
        const own = new Set(
          runtime.subscriptions.choicesOf(account).map((m) => `${m.provider}\u0000${m.id}`),
        );
        snapshot.models = snapshot.models.map((m) =>
          own.has(`${m.provider}\u0000${m.id}`) ? m : { ...m, needsSignIn: true },
        );
      }
      if (runtime.openrouter && Array.isArray(snapshot.models)) {
        try {
          await runtime.openrouter.catalog(account);
        } catch {}
        const overCap = runtime.openrouter.capReached(account);
        snapshot.models = [
          ...snapshot.models,
          ...runtime.openrouter.choices(account).map((model) => ({
            ...model,
            curated: model.tier !== null,
            visible: true,
            older: false,
            ...(overCap ? { overCap: true } : {}),
          })),
        ];
      }
      if (runtime.modelFallback) snapshot.modelFallback = runtime.modelFallback.snapshot(account);
      if (runtime.doctor && account === WORKSPACE_OWNER)
        snapshot.doctorSettings = { ...runtime.doctor.settings(), ...runtime.doctor.glance() };
      if (runtime.customProviders && Array.isArray(snapshot.models)) {
        snapshot.models = [
          ...snapshot.models,
          ...runtime.customProviders
            .choices(account)
            .map((model) => ({ ...model, curated: true, visible: true, older: false })),
        ];
      }
      if (Array.isArray(snapshot.models)) {
        snapshot.models = snapshot.models.map((model) => {
          const check = orchestratorEligibility({
            provider: String(model.provider ?? ''),
            id: String(model.id ?? ''),
            tier:
              model.tier === 'fast' || model.tier === 'strongest'
                ? (model.tier as Tier)
                : model.tier === null
                  ? null
                  : undefined,
            intelligence: typeof model.intelligence === 'number' ? model.intelligence : null,
          });
          return {
            ...model,
            orchestratorEligible: check.eligible,
            ...(check.reason ? { orchestratorBlockReason: check.reason } : {}),
          };
        });
      }
      if (runtime.backgroundModelView)
        snapshot.backgroundModels = runtime.backgroundModelView(account);
      if (Array.isArray(snapshot.workers))
        snapshot.workers = snapshot.workers.filter(
          (worker) => (worker.account ?? WORKSPACE_OWNER) === account,
        );
      if (runtime.execution?.access)
        snapshot.computerAudit = runtime.execution.access.audit(account);
      if (privacy) {
        const scoped = privacy.view();
        const people = access?.people ? access.people() : [];
        const nameOf: NameOf = (key) => people.find((person) => person.key === key)?.name ?? null;
        snapshot.people = people.map((person) => ({
          key: person.key,
          name: person.name,
          email: person.email,
          you: person.key === account,
        }));
        const throughChat = new Set(
          (snapshot.chats ?? []).filter((chat) => !chat.groupId).map((chat) => chat.botId),
        );
        if (Array.isArray(snapshot.bots))
          snapshot.bots = snapshot.bots.map((bot) => {
            const owner = scoped.botOwner(bot.id),
              sees = scoped.canSeeBot(account, bot.id);
            return {
              ...bot,
              access: {
                mine: owner === account,
                owner: nameOf(owner),
                sharedWith: scoped.botSharees(bot.id).map((key) => ({ key, name: nameOf(key) })),
                limited: !sees && throughChat.has(bot.id),
                groupOnly: !sees && !throughChat.has(bot.id),
              },
            };
          });
        if (runtime.groups) groups = groupList(runtime, account, nameOf);
        if (Array.isArray(snapshot.chats))
          snapshot.chats = snapshot.chats.map((chat) => {
            const owner = scoped.chatOwner(chat.id);
            return {
              ...chat,
              access: {
                mine: owner === account,
                owner: nameOf(owner),
                canSend: scoped.canSendIn(account, chat.id),
              },
            };
          });
        snapshot.sharingAudit = privacy
          .auditFor(account, 50)
          .map((row) => ({ ...row, actorName: nameOf(row.actor), personName: nameOf(row.person) }));
      }
    }
    if (runtime.attention)
      snapshot.attention = {
        ...(chatOnly && chatAttention
          ? await chatAttention(
              account,
              principal.accountId,
              selected,
              snapshot.view?.window?.firstId ?? null,
            )
          : await accountAttention(
              account,
              principal.accountId,
              selected,
              snapshot.view?.window?.firstId ?? null,
            )),
        context: principal.context,
      };
    runtime.store.reads.during(() => {
      if (runtime.credentialRequests) {
        snapshot.credentialRequests = runtime.credentialRequests.list(selected as string, account);
        for (const task of selected ? (runtime.taskThreadsOf?.(selected) ?? []) : []) {
          snapshot.credentialRequests.push(
            ...runtime.credentialRequests
              .list(task, account)
              .map((row) => ({ ...row, chatId: selected })),
          );
        }
        if (!chatOnly)
          snapshot.secrets = runtime.vault
            .list(account, { check: false })
            .map(({ id: _id, ...secret }) => secret);
      }
      if (runtime.costs)
        snapshot.runCosts = selected ? runtime.costs.chatRuns({ account, chatId: selected }) : [];
      snapshot.tokenRuns =
        selected && runtime.reminderRequests ? runtime.reminderRequests.tokenRuns(selected) : [];
      assertVisible();
      if (!chatOnly && runtime.viewSettings)
        snapshot.viewSettings = runtime.viewSettings.view(account);
      if (runtime.aboutYou)
        snapshot.aboutYou = selected
          ? {
              ...runtime.aboutYou.applies(selected, account),
              saved: runtime.aboutYou.savedIn(account, selected),
            }
          : null;
      if (runtime.recaps)
        snapshot.recentWork = selected ? runtime.recaps.shown(selected, account) : null;
      if (runtime.conversationGoals)
        snapshot.conversationGoals = selected
          ? runtime.conversationGoals.forChat(selected, account)
          : null;
      if (runtime.workItems) {
        const items = selected
          ? (runtime.workItems.forPanel?.(selected, account) ??
            runtime.workItems.forChat(selected, account))
          : [];
        const watched = runtime.watches ? runtime.watches.attach(items) : items;
        const goals = runtime.goalRuns ? runtime.goalRuns.attach(watched) : watched;
        const controlled = goals.map((item) => ({
          ...item,
          canControl: runtime.workControls?.canControl(account, item.id) ?? false,
        }));
        snapshot.work = runtime.workEndings ? runtime.workEndings.attach(controlled) : controlled;
      }
    });
    if (chatOnly) return snapshot;
    const signals = rosterSignals({
      items: snapshot.attention?.items ?? [],
      chats: snapshot.chats ?? [],
      bots: snapshot.bots ?? [],
      groups: groups ?? [],
    });
    if (runtime.botRoster && runtime.desks)
      snapshot.bots = runtime.botRoster.project(
        account,
        runtime.desks.audienceOf(account),
        snapshot.bots as Listed<'bots'>,
        (snapshot.chats as Listed<'chats'>).map((chat) => chat.id),
        signals.bots,
      );
    if (groups)
      snapshot.groups = groups.map((group) => ({
        ...group,
        roster: {
          signal: signals.groups.get(group.id)?.signal ?? (group.unread > 0 ? 'reply' : null),
          waiting: signals.groups.get(group.id)?.waiting ?? null,
        },
      }));
    if (runtime.calls) {
      snapshot.settings = {
        ...((snapshot.settings as Record<string, unknown> | undefined) ?? {}),
        callsOn: runtime.calls.accountCallsOn(account),
      };
      snapshot.bots = (snapshot.bots as Listed<'bots'>).map((bot) => ({
        ...bot,
        callOnNeedsYou: runtime.calls!.botCallsOn(account, bot.id),
      }));
    }
    if (runtime.voice)
      snapshot.bots = (snapshot.bots as Listed<'bots'>).map((bot) => ({
        ...bot,
        voice: runtime.voice!.botVoice(account, bot.id),
      }));
    if (snapshot.attention) snapshot.attention.count = signals.count;
    if (runtime.starterBotSeeded) snapshot.starterBotSeeded = runtime.starterBotSeeded(account);
    return snapshot;
  };
}
