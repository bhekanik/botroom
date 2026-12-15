import { createChatActions } from './chat-actions.ts';
import { createGroupApplication } from './groups.ts';
import type { GroupDependencies } from './groups.ts';
import { createLibraryApplication } from './library.ts';
import { createPageApplication } from './pages.ts';
import { createWorkspaceApplication } from './workspace.ts';
import { ApplicationFailure } from '../access/index.ts';
import { createGuards, notFound } from './application-guards.ts';
import type { GuardRuntime } from './application-guards.ts';
import { IMAGE_TYPES } from '../tools/index.ts';
import { createWorkspaceReader } from './workspace-state.ts';
import { createStopRetries } from './stop-retry.ts';
import type { ReaderDependencies, ReaderPrivacy, ReaderRuntime } from './workspace-state.ts';
import { MessageReactionStorage, ReactionConflict } from './message-reaction-storage.ts';
import type { UserRequests } from '../conversation/index.ts';
import type { Execution } from '../execution/index.ts';
import type { Groups, createGroupCloser, createGroupRunner } from '../groups/index.ts';
import type { Access, Principal } from '../access/index.ts';
import type { OpenRouter } from '../models/index.ts';
import type { Attention, EventBus } from '../notifications/index.ts';
import type { PageView, Pages } from '../pages/index.ts';
import type { createMediaProxy } from '../tools/index.ts';
import type { Vault } from '../vault/index.ts';

type ChatActionDeps = Parameters<typeof createChatActions>[0];
type RetryChange = Parameters<ChatActionDeps['retry']>[2];
type GroupTargets = Parameters<NonNullable<GroupDependencies['interactions']>>[2];
type LibraryDeps = Parameters<typeof createLibraryApplication>[0];
type RetryOptions = {
  account: string;
  actionId: string;
  model: NonNullable<RetryChange['model']> | null;
  scope?: NonNullable<RetryChange['scope']>;
  regenerate?: boolean;
  content?: string | null;
  expectedRunId?: string | null;
};
type LibraryLink = { id: string; chatId: string; created: number } & Record<string, unknown>;
type SavedText = { text: string; name?: string | undefined };
type SavedFile = { account: string; chatId: string; entryId: string | number; actionId: string } & (
  | { bytes: Buffer; name: string }
  | { name: string | undefined; text: string }
);
type SurfaceRuntime = GuardRuntime &
  ReaderRuntime & {
    userRequests?: Pick<UserRequests, 'list' | 'markUnneeded'> | null;
    openrouter?: Pick<OpenRouter, 'catalog'> | null;
    retryTurn: (chatId: string, options: RetryOptions) => Promise<unknown>;
    groups?: Groups | null;
    attention?: Pick<Attention, 'seeThreads'> | null;
    groupRunner?: ReturnType<typeof createGroupRunner> | null;
    groupCloser?: Pick<ReturnType<typeof createGroupCloser>, 'closing' | 'restore'> | null;
    events?: Pick<EventBus, 'publish'> | null;
    execution: Pick<Execution, 'access' | 'botArtifacts' | 'artifactVisibleTo'>;
    savedFilesOf?: ((account: string, ids: string[]) => Set<string>) | null;
    libraryLinks?: {
      jobFilesFor(
        account: string,
        artifactIds: string[],
      ): { hidden: Set<string>; removable: Set<string> };
      list(botId: string, account: string): LibraryLink[];
    } | null;
    requestSizes?: ((account: string, linkIds: string[]) => Map<string, number>) | null;
    media?: ReturnType<typeof createMediaProxy> | null;
    saveFile: (file: SavedFile) => Promise<unknown>;
    removeSavedFile: (input: { account: string; id: string }) => unknown;
    deleteRequestItems: (input: {
      account: string;
      libraryId: string;
    }) => ReturnType<LibraryDeps['deleteRequest']>;
    pages?: Pages | null;
    pagesConfig: { host?: string | null };
    vault: Pick<Vault, 'list' | 'redactor'>;
  };
type CardReader = (
  principal: Principal,
  chatId: string,
  callId: string,
) => Promise<{ title: unknown; html: string; marked: boolean } | null>;
type SurfaceOptions = {
  runtime: SurfaceRuntime;
  privacy: ReaderPrivacy;
  access?: Pick<Access, 'people'> | null;
  assertPrincipal: GroupDependencies['assertPrincipal'];
  readerDependencies: ReaderDependencies;
  card: CardReader;
};

const invalid = (words: string) => new ApplicationFailure('invalid_input', words);

export function createSurfaceApplications({
  runtime,
  privacy,
  access,
  assertPrincipal,
  readerDependencies,
  card,
}: SurfaceOptions) {
  const { chatOf, sendIn } = createGuards({ runtime, privacy });
  const people = () => (access?.people ? access.people() : []);
  const nameOf = (key: string | null) =>
    people().find((person) => person.key === key)?.name ?? null;
  const need = <Service>(service: Service | null | undefined, what: string): Service =>
    service ??
    (() => {
      throw new ApplicationFailure('unavailable', `${what} aren’t available here.`);
    })();
  const seeGroup = (principal: Principal, groupId: string) => {
    if (typeof groupId !== 'string' || !runtime.groups?.isMember(principal.account, groupId))
      throw notFound('Group');
  };
  const readWorkspace = createWorkspaceReader({ runtime, privacy, access, ...readerDependencies });
  const stopRetries = runtime.store?.db
    ? createStopRetries(
        runtime.store.db,
        runtime.stopWorkSuperseded,
        readerDependencies.isStopInFlight,
      )
    : null;

  const workspace = createWorkspaceApplication({
    assertPrincipal,
    read: (principal, query) => readWorkspace(principal, query),
    feedback: (principal, chatId, requestId) => {
      chatOf(principal, chatId);
      return need(runtime.userRequests, 'Requests').markUnneeded(
        chatId,
        principal.account,
        requestId,
      );
    },
    requests: (principal, chatId, query) => {
      chatOf(principal, chatId);
      if (!runtime.userRequests)
        throw new ApplicationFailure('unavailable', 'Requests are unavailable.');
      return runtime.userRequests.list(chatId, principal.account, {
        offset: Number(query.offset ?? 0),
        limit: Number(query.limit ?? 40),
      });
    },
  });

  const chatActions = createChatActions({
    assertPrincipal,
    retry: async (
      principal,
      chatId,
      { operationId, model, scope, regenerate, content, expectedRunId },
    ) => {
      chatOf(principal, chatId);
      sendIn(principal, chatId);
      if (model?.provider === 'openrouter')
        await runtime.openrouter?.catalog(principal.account).catch(() => null);
      return runtime.retryTurn(chatId, {
        account: principal.account,
        actionId: operationId,
        model: model ?? null,
        scope: scope ?? 'once',
        regenerate: regenerate ?? false,
        content: content ?? null,
        expectedRunId: expectedRunId ?? null,
      });
    },
  });

  const reactions = runtime.store?.db
    ? new MessageReactionStorage(runtime.store.db, (work) => runtime.store.tx(work), 'group')
    : null;
  async function reactionTargets(
    principal: Principal,
    groupId: string,
    targets: GroupTargets,
    write = false,
  ) {
    seeGroup(principal, groupId);
    if (write && runtime.groups!.get(groupId)?.archivedAt !== null)
      throw invalid('This group is archived.');
    const runner = need(runtime.groupRunner, 'Groups');
    const quotes = await runner.quotes(groupId, principal.account, targets);
    await assertPrincipal(principal);
    seeGroup(principal, groupId);
    if (write && runtime.groups!.get(groupId)?.archivedAt !== null)
      throw invalid('This group is archived.');
    if (write && quotes.some((quote) => quote.role === 'user' && quote.authorName === 'You'))
      throw invalid('You can only react to someone else’s message.');
    if (!reactions) throw new ApplicationFailure('unavailable', 'Group reactions are unavailable.');
  }
  const groups = createGroupApplication({
    assertPrincipal,
    interactions: async (principal, groupId, targets) => {
      await reactionTargets(principal, groupId, targets);
      return {
        messages: targets.map((target) => reactions!.read(principal.accountId, groupId, target)),
      };
    },
    react: async (principal, groupId, change) => {
      await reactionTargets(principal, groupId, [change.target], true);
      let result;
      try {
        result = reactions!.set(principal.accountId, groupId, change);
      } catch (error) {
        if (error instanceof ReactionConflict)
          throw new ApplicationFailure('idempotency_conflict', error.message);
        if (error instanceof Error && error.message === 'Choose one emoji.')
          throw invalid(error.message);
        throw error;
      }
      if (result.changed)
        runtime.events?.publish(
          'group.updated',
          { groupId },
          { audience: new Set(runtime.groups!.people(groupId)) },
        );
      return result.receipt;
    },
    transcript: async (principal, groupId, window) => {
      seeGroup(principal, groupId);
      const transcript = await need(runtime.groupRunner, 'Groups').transcript(
        groupId,
        principal.account,
        window,
      );
      if (!stopRetries) return transcript;
      const retryOf = stopRetries(principal.account);
      const stopRetry = runtime.groups!.chatsOf(groupId).flatMap(({ botId, chatId }) => {
        const run = runtime.store.latestRun(chatId);
        const retry = retryOf(chatId, run?.id, run?.created);
        return retry ? [{ botId, chatId, ...retry }] : [];
      });
      return { ...(transcript as object), stopRetry };
    },
    window: async (principal, groupId, runId) => {
      seeGroup(principal, groupId);
      return need(runtime.groupRunner, 'Groups').window(groupId, principal.account, runId);
    },
    create: async (
      principal,
      { name, people: invited, botIds, persistent, operationId, message },
    ) => {
      const runner = need(runtime.groupRunner, 'Groups'),
        keys = people().map((person) => person.key);
      if (invited.some((person) => !keys.includes(person)))
        throw invalid('Choose people in this workspace.');
      const created = runner.create({
        account: principal.account,
        name,
        people: invited,
        botIds,
        persistent,
        actionId: operationId,
      });
      if (message)
        await runner.post({
          groupId: created.id,
          account: principal.account,
          content: message.content,
          addressed: message.addressed ?? [],
          requestId: `${operationId}:first`,
        });
      return created;
    },
    post: (principal, groupId, { content, addressed, operationId, replyTo }) => {
      seeGroup(principal, groupId);
      return need(runtime.groupRunner, 'Groups').post({
        groupId,
        account: principal.account,
        content,
        addressed: addressed ?? [],
        requestId: operationId,
        replyTo: replyTo ?? null,
        assertCurrent: () => assertPrincipal(principal),
      });
    },
    retry: (principal, groupId, { botId, operationId, model }) => {
      seeGroup(principal, groupId);
      const group = runtime.groups!.get(groupId);
      if (!group || group.archivedAt)
        throw invalid('This group was tidied. Restore it to keep talking.');
      const chatId = runtime.groups!.hasBot(groupId, botId)
        ? runtime.groups!.backingChat(groupId, botId)
        : null;
      if (!chatId) throw invalid('That bot hasn’t answered in this group yet.');
      return runtime.retryTurn(chatId, {
        account: principal.account,
        actionId: operationId,
        model: model ?? null,
      });
    },
    read: (principal, groupId, through) => {
      seeGroup(principal, groupId);
      const last = runtime.groups!.lastMessageId(groupId);
      runtime.groups!.markRead(
        groupId,
        principal.account,
        Math.min(Number.isSafeInteger(through) ? (through as number) : last, last),
      );
      runtime.attention?.seeThreads(
        principal,
        runtime.groups!.chatsOf(groupId).map((thread) => thread.chatId),
      );
      return {};
    },
    member: async (principal, groupId, who) => {
      seeGroup(principal, groupId);
      const runner = need(runtime.groupRunner, 'Groups');
      if ('person' in who && !people().some((person) => person.key === who.person))
        throw invalid('Choose someone in this workspace.');
      if ('person' in who)
        await (who.add
          ? runner.addPerson(principal.account, groupId, who.person)
          : runner.removePerson(principal.account, groupId, who.person));
      else
        await (who.add
          ? runner.addBot(principal.account, groupId, who.botId)
          : runner.removeBot(principal.account, groupId, who.botId));
      return {};
    },
    settings: (principal, groupId, { name, persistent, operationId }) => {
      seeGroup(principal, groupId);
      runtime.groups!.replay(
        operationId,
        groupId,
        JSON.stringify(['settings', principal.account, groupId, name ?? null, persistent ?? null]),
        () => {
          runtime.groups!.settings(groupId, { name, persistent });
          if (persistent !== undefined)
            runtime.groups!.system(
              groupId,
              persistent
                ? `${nameOf(principal.account) ?? 'Someone'} kept this group`
                : `${nameOf(principal.account) ?? 'Someone'} turned off Keep`,
              principal.account,
            );
          return {};
        },
      );
      runtime.events?.publish(
        'group.updated',
        { groupId },
        { audience: new Set(runtime.groups!.people(groupId)) },
      );
      return {};
    },
    leave: async (principal, groupId) => {
      seeGroup(principal, groupId);
      await need(runtime.groupRunner, 'Groups').removePerson(
        principal.account,
        groupId,
        principal.account,
      );
      return {};
    },
    restore: (principal, groupId) => {
      seeGroup(principal, groupId);
      return need(runtime.groupCloser, 'Groups').restore(principal.account, groupId, nameOf);
    },
  });

  const library = createLibraryApplication({
    assertPrincipal,
    canSeeBot: (principal, botId) =>
      runtime.store.bots().some((bot) => bot.id === botId) &&
      privacy.canSeeBot(principal.account, botId),
    list: (principal, botId) => {
      const account = principal.account;
      const visible = runtime.execution
        .botArtifacts(botId)
        .filter(
          (artifact) =>
            privacy.canSeeChat(account, artifact.chatId) &&
            runtime.execution.artifactVisibleTo(artifact.id, account),
        );
      const ids = visible.map((artifact) => artifact.id);
      const saved = runtime.savedFilesOf?.(account, ids) ?? new Set();
      const { hidden, removable } = runtime.libraryLinks?.jobFilesFor(account, ids) ?? {
        hidden: new Set(),
        removable: new Set(),
      };
      const files = visible
        .filter((artifact) => !hidden.has(artifact.id))
        .map((artifact) => {
          const row = { ...artifact, kind: artifact.jobId.startsWith('saved:') ? 'saved' : 'job' };
          return saved.has(artifact.id) || removable.has(artifact.id)
            ? { ...row, mine: true }
            : row;
        });
      const links = (runtime.libraryLinks?.list(botId, account) ?? []).filter((link) =>
        privacy.canSeeChat(account, link.chatId),
      );
      const sizes =
        runtime.requestSizes?.(
          account,
          links.map((link) => link.id),
        ) ?? new Map();
      return {
        artifacts: [
          ...files,
          ...links.map((link) =>
            sizes.has(link.id) ? { ...link, request: sizes.get(link.id) } : link,
          ),
        ].sort((a, b) => b.created - a.created),
      };
    },
    save: async (principal, chatId, { entryId, operationId, ...content }) => {
      chatOf(principal, chatId);
      sendIn(principal, chatId);
      const image =
        'image' in content
          ? await need(runtime.media, 'Pictures').image(content.image.url, content.image.signature)
          : null;
      return runtime.saveFile({
        account: principal.account,
        chatId,
        entryId,
        actionId: operationId,
        ...(image
          ? {
              bytes: image.bytes,
              name: `image.${IMAGE_TYPES[image.type as keyof typeof IMAGE_TYPES]}`,
            }
          : { name: (content as SavedText).name, text: (content as SavedText).text }),
      });
    },
    remove: (principal, id) => runtime.removeSavedFile({ account: principal.account, id }),
    deleteRequest: (principal, id) =>
      runtime.deleteRequestItems({ account: principal.account, libraryId: id }),
  });

  const pages = runtime.pages
    ? (() => {
        const store = runtime.pages;
        const botName = (botId: string) => {
          try {
            return runtime.store.bot(botId).name;
          } catch {
            return 'A deleted bot';
          }
        };
        const named = (page: PageView) => ({ ...page, botName: botName(page.botId) });
        const botOf = (principal: Principal, botId: string) => {
          let bot: ReturnType<SurfaceRuntime['store']['bot']> | null = null;
          try {
            bot = runtime.store.bot(botId);
          } catch {}
          if (!bot || !privacy.canSeeBot(principal.account, bot.id)) throw notFound('Bot');
          return bot;
        };
        return createPageApplication({
          assertPrincipal,
          list: (principal, botId) => ({
            pages: store
              .list(
                principal.account,
                botId === undefined ? {} : { botId: botOf(principal, botId).id },
              )
              .map(named),
            expiryDays: store.expiryDays(principal.account),
            networkAllowed: store.networkAllowed,
            pagesHost: runtime.pagesConfig.host || null,
          }),
          visibility: (principal, pageId, visibility) => ({
            page: named(store.setVisibility(principal.account, pageId, visibility)),
          }),
          keep: (principal, pageId, keep) => ({
            page: named(store.setKeep(principal.account, pageId, keep)),
          }),
          remove: async (principal, pageId) => ({
            page: named(await store.delete(principal.account, pageId)),
          }),
          fromCard: async (principal, chatId, callId) => {
            const chat = chatOf(principal, chatId);
            const existing = store.madeFrom(principal.account, chat.id, callId);
            if (existing) return { page: named(existing) };
            const found = await card(principal, chat.id, callId);
            if (!found) throw notFound('Card');
            return {
              page: named(
                await store.publish({
                  account: principal.account,
                  botId: chat.botId,
                  chatId: chat.id,
                  marked: found.marked,
                  title: found.title,
                  html: found.html,
                  fromCall: callId,
                  redact: runtime.vault.redactor(principal.account),
                }),
              ),
            };
          },
          expiry: (principal) => ({ expiryDays: store.expiryDays(principal.account) }),
          setExpiry: (principal, days) => store.setExpiryDays(principal.account, days),
        });
      })()
    : null;

  return { ...workspace, ...chatActions, ...groups, ...library, ...(pages ?? {}) };
}
