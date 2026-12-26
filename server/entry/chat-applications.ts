import {
  ApplicationReceipts,
  ConversationRefusal,
  createChatApplication,
  createConversationApplication,
  createDecisionApplication,
  createMessageInteractionApplication,
  createStopRetries,
  filterSnapshot,
} from '../application/index.ts';
import { requireBot, tokenMay, ApplicationFailure } from '../access/index.ts';
import {
  FILE_LIMITS,
  buildRunDetails,
  publicEntry,
  runChat,
  targetMessage,
} from '../conversation/index.ts';
import type { Access, Privacy } from '../access/index.ts';
import { rosterSignals } from '../bots/index.ts';
import type { createAccessChecks } from './access-checks.ts';
import type { ChatDependencies, HttpRuntime, Runtime, Snapshot } from './http-runtime.ts';
import type { createWorkspaceReads } from './workspace-reads.ts';

type DecisionDependencies = Parameters<typeof createDecisionApplication>[0];
type ResourceChatRow = { chatId: string | null };
type AccessChecks = ReturnType<typeof createAccessChecks>;
type WorkspaceReads = ReturnType<typeof createWorkspaceReads>;
type ChatApplicationOptions = Pick<
  AccessChecks,
  'eventFeed' | 'soleAudience' | 'assertChat' | 'assertPrincipal'
> &
  Pick<WorkspaceReads, 'readTranscriptPage' | 'accountAttention'> & {
    runtime: HttpRuntime;
    privacy: Privacy;
    access: Access | undefined;
  };

export function composeChatApplications({
  runtime,
  privacy,
  access,
  eventFeed,
  soleAudience,
  assertChat,
  assertPrincipal,
  readTranscriptPage,
  accountAttention,
}: ChatApplicationOptions) {
  const archivedGroupChat = (chatId: string) => {
    const groupId = runtime.groups?.groupOfChat(chatId);
    return !!groupId && runtime.groups.get(groupId)?.archivedAt != null;
  };
  const applicationReceipts = runtime.store?.db ? new ApplicationReceipts(runtime.store.db) : null;
  let isStopInFlight:
    | ((account: string, operationId: string, runId?: string) => boolean)
    | undefined;
  const stopRetries = applicationReceipts
    ? createStopRetries(
        runtime.store.db,
        runtime.stopWorkSuperseded,
        (account, operationId, runId) =>
          isStopInFlight ? isStopInFlight(account, operationId, runId) : false,
      )
    : null;
  const chatApplication =
    runtime.chatOperationReferences && runtime.requestDispatches && runtime.inputEvidence
      ? createChatApplication({
          events: eventFeed,
          references: runtime.chatOperationReferences,
          hasUncertainty: (id) => runtime.requestDispatches.hasUncertainty(id),
          assertChat,
          hasDispatch: (id) => runtime.requestDispatches.hasDispatch(id),
          ownOperation: (principal, operationId) =>
            !principal.token || access!.tokenMadeOperation(principal.token.id, operationId),
          bound: (principal, operationId) => {
            if (principal.token) access!.recordTokenOperation(principal.token.id, operationId);
          },
          assertDream: (principal, id) => {
            const job = runtime.dream.job(id);
            if (!job) throw new ApplicationFailure('not_found', 'Operation not found.');
            assertChat(principal, job.chatId, 'receipt');
          },
          nativeRequestExists: (id) =>
            !!runtime.store.db
              .prepare(
                'SELECT 1 FROM input_receipts WHERE requestId=? UNION ALL SELECT 1 FROM steering_receipts WHERE requestId=? UNION ALL SELECT 1 FROM runs WHERE requestId=? UNION ALL SELECT 1 FROM dream_requests WHERE requestId=? LIMIT 1',
              )
              .get(id, id, id, `owner:${id}`),
          submit: (...args) => runtime.submit(...(args as Parameters<Runtime['submit']>)),
          noteClientSurface: (chatId, surface) => runtime.noteClientSurface?.(chatId, surface),
          readReply: async (principal, chatId, target) => {
            await assertPrincipal(principal);
            assertChat(principal, chatId, 'read');
            const entries = (await runtime.transcript(chatId)).entries ?? [];
            await assertPrincipal(principal);
            assertChat(principal, chatId, 'read');
            const quote = targetMessage(entries, target);
            if (!quote) throw new ApplicationFailure('not_found', 'Message not found.');
            return { ...quote, text: quote.text.slice(0, 32_000) };
          },
          readRun: async (principal, reference) => {
            await assertPrincipal(principal);
            const evidence = await runtime.inputEvidence(
              reference.ownerId,
              reference.nativeRequestId,
              () => assertChat(principal, reference.chatId, 'receipt'),
            );
            await assertPrincipal(principal);
            assertChat(principal, reference.chatId, 'receipt');
            return evidence as Awaited<ReturnType<ChatDependencies['readRun']>>;
          },
          readDream: async (id) =>
            (runtime.dream.job(id) ?? null) as Awaited<ReturnType<ChatDependencies['readDream']>>,
          readState: async (principal, selected) => {
            await assertPrincipal(principal);
            const attention = runtime.attention
              ? await accountAttention(principal.account, principal.accountId, null)
              : null;
            const snapshot = await runtime.snapshot(selected, principal.account);
            await assertPrincipal(principal);
            if (selected !== null) assertChat(principal, selected, 'read');
            const projected = filterSnapshot(
              snapshot,
              runtime,
              privacy,
              principal.account,
              selected,
            ) as Snapshot;
            const named = <Item>(list: Item[], botOf: (item: Item) => string) =>
              principal.token
                ? list.filter((item) => tokenMay(principal.token!, 'read', botOf(item)))
                : list;
            const signals = rosterSignals({
              items: attention?.items ?? [],
              chats: named(projected.chats, (chat) => chat.botId),
              bots: named(projected.bots, (bot) => bot.id),
              groups: runtime.groups?.listFor(principal.account) ?? [],
            });
            const direct = new Set(
              projected.chats
                .filter((chat) => !privacy.isGroupChat(chat.id))
                .map((chat) => chat.botId),
            );
            const groupOnly = (botId: string) =>
              !privacy.canSeeBot(principal.account, botId) && !direct.has(botId);
            if (runtime.botRoster && runtime.desks) {
              const bots = projected.bots.map((bot) => ({
                ...bot,
                access: { groupOnly: groupOnly(bot.id) },
              }));
              projected.bots = runtime.botRoster.project(
                principal.account,
                runtime.desks.audienceOf(principal.account),
                bots,
                projected.chats.map((chat) => chat.id),
                signals.bots,
              );
            }
            const retryOf = principal.token ? null : stopRetries?.(principal.account);
            const visibleBots = named(projected.bots, (bot) => bot.id);
            const rawComputers =
              !principal.token && runtime.cloud
                ? runtime.cloud.botComputers(
                    principal.account,
                    visibleBots.map((bot) => bot.id),
                    (botId) => privacy.botOwner(botId),
                  )
                : undefined;
            const botComputers = rawComputers
              ? Object.fromEntries(
                  Object.entries(rawComputers).map(([botId, computer]) => [
                    botId,
                    {
                      state: computer.state,
                      host: computer.host,
                      controlledBy: computer.controlledBy,
                      inUse: computer.inUse,
                      ...(computer.needsYou ? { needsYou: true } : {}),
                      ...(computer.needsReason ? { needsReason: computer.needsReason } : {}),
                    },
                  ]),
                )
              : undefined;
            return {
              bots: visibleBots.map(({ id, name, face, activity, roster }) => ({
                id,
                name,
                face,
                ...(activity ? { activity } : {}),
                roster,
                notificationsMuted: runtime.botNotifications?.muted(principal.account, id) ?? false,
                callOnNeedsYou: runtime.calls?.botCallsOn(principal.account, id) ?? false,
                voice: runtime.voice?.botVoice(principal.account, id) ?? null,
                access: { groupOnly: groupOnly(id) },
              })),
              chats: named(projected.chats, (chat) => chat.botId).map((chat) => ({
                id: chat.id,
                botId: chat.botId,
                title: chat.title,
                busy: !!chat.busy,
                canSend:
                  privacy.canSendIn(principal.account, chat.id) && !privacy.isGroupChat(chat.id),
                archived: archivedGroupChat(chat.id),
                kind: chat.kind ?? null,
                groupId: chat.groupId ?? null,
                preview: chat.preview ?? null,
                lastRunStatus: chat.lastRunStatus ?? null,
                lastRunId: chat.lastRunId ?? null,
                runStarted: chat.runStarted ?? null,
                stopRetry: retryOf?.(chat.id, chat.lastRunId, chat.runStarted ?? undefined) ?? null,
              })),
              activityPosition:
                eventFeed && snapshot.activityCursor !== undefined
                  ? { epoch: eventFeed.position().epoch, cursor: snapshot.activityCursor as string }
                  : undefined,
              settings: {
                timezone: projected.settings?.timezone ?? null,
                callsOn: runtime.calls?.accountCallsOn(principal.account) ?? false,
              },
              selected,
              view:
                selected === null || !projected.view
                  ? null
                  : { entries: projected.view.entries.map(publicEntry) },
              ...(attention ? { attention: { count: signals.count } } : {}),
              ...(botComputers ? { botComputers } : {}),
            };
          },
        })
      : null;
  const decisionApplication =
    applicationReceipts && runtime.execution && runtime.requesters
      ? createDecisionApplication({
          receipts: applicationReceipts,
          approval: (id) => runtime.execution.approval(id),
          decide: (input) => runtime.execution.decideApproval(input),
          recheck: (input) => runtime.execution.recheckApproval(input),
          run: (id) => runtime.store.runById(id) ?? null,
          currentRun: (chatId) => runtime.store.latestRun(chatId) ?? null,
          runAccount: (id) => runtime.requesters.run(id),
          canReadChat: (account, chatId) => privacy.canSeeChat(account, chatId),
          approvalAccount: (workerId) => runtime.execution.access.account(workerId),
          approvalAuthorized: (id, account) => {
            const approval = runtime.execution.approval(id);
            const job = approval && runtime.execution.job(approval.jobId);
            return (
              !!job &&
              job.requester === account &&
              (!runtime.policy.owns || runtime.policy.owns(account, job.botId))
            );
          },
          stop: (chatId) => runtime.stop(chatId),
          stopWorkSuperseded: runtime.stopWorkSuperseded,
          hasOutstandingWork: (chatId) => runtime.pendingTeammateTask?.(chatId) ?? false,
          soleAudience,
          stopChanged: (chatId, account) => {
            const audience = new Set([account]);
            runtime.events.publish('chat.updated', { chatId }, { audience });
            const groupId = runtime.groups?.groupOfChat(chatId);
            if (groupId) runtime.events.publish('group.updated', { groupId }, { audience });
          },
        })
      : null;
  isStopInFlight = decisionApplication?.isStopInFlight;
  const messageInteractionApplication = runtime.messageReactions
    ? createMessageInteractionApplication({
        reactions: runtime.messageReactions,
        assertPrincipal,
        assertChat,
        readEntries: async (chatId) => (await runtime.transcript(chatId)).entries ?? [],
        changed: (chatId) =>
          runtime.events.publish(
            'chat.updated',
            { chatId },
            { audience: privacy.chatAudience(chatId) },
          ),
        deliverReaction: async ({ principal, chatId, operationId, emoji, target }) => {
          const excerpt = target.text.replace(/\s+/g, ' ').trim().slice(0, 240);
          const content = [
            `[Emoji reaction from user: ${emoji}]`,
            `Reacted to your message: "${excerpt}"`,
            'Treat this emoji reaction as a real user response. Reply concisely if a follow-up or acknowledgement makes sense.',
          ].join('\n');
          try {
            await runtime.submit(chatId, content, `reaction:${operationId}`, null, {
              source: 'reaction',
              account: principal.account,
            });
          } catch (error) {
            runtime.store.log(
              chatId,
              'reaction',
              `Reaction turn did not start: ${(error as { message?: string }).message ?? String(error)}`,
            );
          }
        },
      })
    : null;
  const conversationApplication =
    runtime.desks && runtime.attachments && runtime.execution
      ? createConversationApplication({
          assertPrincipal,
          assertChat,
          openDesk: async (principal, botId) => {
            requireBot(principal, 'chat', botId, 'Bot');
            if (
              !runtime.store.bots().some((bot) => bot.id === botId) ||
              !privacy?.canSeeBot(principal.account, botId)
            )
              throw new ConversationRefusal('Bot not found.', 404);
            const chat = await runtime.desks.ensure(botId, principal.account);
            return { id: chat.id, botId: chat.botId };
          },
          readTranscript: (_chatId, params) => readTranscriptPage(params),
          uploadAttachment: ({ chatId, attachmentId, accountId, name, mime, bytes }) => {
            const chat = runtime.store.chat(chatId);
            if (
              runtime.policy.decide({ action: 'inspect', resource: 'attachments' }, [
                ...chat.lineage,
                chat.botId,
              ]).decision !== 'allow'
            )
              throw new ConversationRefusal('Attachment access blocked by policy.');
            const limit =
              mime === 'text/plain'
                ? FILE_LIMITS.textBytes
                : ['image/png', 'image/jpeg'].includes(mime)
                  ? FILE_LIMITS.imageBytes
                  : FILE_LIMITS.fileBytes;
            if (bytes.length > limit)
              throw new ConversationRefusal('Attachment exceeds its byte limit.');
            return runtime.attachments.upload({
              chatId,
              id: attachmentId,
              accountId,
              name,
              mime,
              bytes,
            });
          },
          deleteAttachment: (chatId, attachmentId) =>
            runtime.attachments.remove(chatId, attachmentId),
          dismissConversationRequest: runtime.conversationRequests
            ? (chatId, account, requestId) =>
                runtime.conversationRequests!.dismiss(chatId, account, requestId)
            : undefined,
          resourceChat: (kind, id) =>
            kind === 'attachment'
              ? ((
                  runtime.store.db.prepare('SELECT chatId FROM attachments WHERE id=?').get(id) as
                    | ResourceChatRow
                    | undefined
                )?.chatId ?? null)
              : ((
                  runtime.store.db
                    .prepare(
                      "SELECT COALESCE(s.chatId, j.chatId, h.deskChatId) AS chatId FROM artifacts a LEFT JOIN execution_jobs j ON j.id=a.jobId LEFT JOIN artifact_saves s ON s.artifactId=a.id LEFT JOIN helper_runs h ON a.jobId='helper-report:'||h.childChatId WHERE a.id=?",
                    )
                    .get(id) as ResourceChatRow | undefined
                )?.chatId ?? null),
          readResource: async (kind, id, chatId, account) => {
            if (kind === 'attachment') {
              const { row, bytes } = await runtime.attachments.bytes(chatId, id);
              return {
                bytes,
                mime: ['image/png', 'image/jpeg'].includes(row.mime)
                  ? row.mime
                  : 'application/octet-stream',
                name: row.name,
              };
            }
            if (!runtime.execution.artifactVisibleTo(id, account))
              throw new ConversationRefusal('Artifact not found.', 404);
            const artifact = runtime.execution.artifact(id);
            if (!artifact) throw new ConversationRefusal('Artifact not found.', 404);
            return { bytes: artifact.data, mime: 'application/octet-stream', name: artifact.name };
          },
          runChat: (runId) => runChat(runtime.store, runId),
          runDetails: (runId, account) => buildRunDetails(runtime, account, runId),
        })
      : null;
  return {
    applicationReceipts,
    chatApplication,
    decisionApplication,
    messageInteractionApplication,
    conversationApplication,
  };
}
