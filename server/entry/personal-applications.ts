import {
  createAttentionApplication,
  createBotApplication,
  createBotNotificationsApplication,
  createBotRosterApplication,
  createCallsApplication,
  createDeviceApplication,
  createMeetingsApplication,
  createPeopleApplication,
  createOutboundPhoneApplication,
  createPushApplication,
  filterSnapshot,
  visibleMentions,
} from '../application/index.ts';
import { tokenMay } from '../access/index.ts';
import type { ApplicationReceipts } from '../application/index.ts';
import { resolveFace } from '../bots/index.ts';
import type { CreateBotInput, Mention } from '../bots/index.ts';
import type { Access, Privacy } from '../access/index.ts';
import { rosterSignals } from '../bots/index.ts';
import { buildOutboundCallSummaryPrompt } from '../voice/index.ts';
import type { createAccessChecks } from './access-checks.ts';
import type { HttpRuntime, Snapshot, SnapshotBot } from './http-runtime.ts';
import type { createWorkspaceReads } from './workspace-reads.ts';

type AccessChecks = ReturnType<typeof createAccessChecks>;
type WorkspaceReads = ReturnType<typeof createWorkspaceReads>;
type PersonalApplicationOptions = Pick<
  AccessChecks,
  'assertPrincipal' | 'ownerEffect' | 'botOfChat'
> &
  Pick<WorkspaceReads, 'accountAttention'> & {
    runtime: HttpRuntime;
    privacy: Privacy;
    access: Access | undefined;
    applicationReceipts: ApplicationReceipts | null;
  };

export function composePersonalApplications({
  runtime,
  privacy,
  access,
  applicationReceipts,
  assertPrincipal,
  ownerEffect,
  botOfChat,
  accountAttention,
}: PersonalApplicationOptions) {
  const botApplication = privacy
    ? createBotApplication({
        assertPrincipal,
        visibleBots: async (principal) => {
          const snapshot = await runtime.snapshot(null, principal.account);
          await assertPrincipal(principal);
          const projected = filterSnapshot(
            snapshot,
            runtime,
            privacy,
            principal.account,
            null,
          ) as Snapshot;
          return principal.token
            ? projected.bots.filter((bot: SnapshotBot) =>
                tokenMay(principal.token!, 'read', bot.id),
              )
            : projected.bots;
        },
        canSee: (principal, botId) =>
          runtime.store.bots().some((bot) => bot.id === botId) &&
          privacy.canSeeBot(principal.account, botId),
        owns: (principal, botId) => privacy.ownsBot(principal.account, botId),
        formerNames: (botId) => runtime.botNames.formerNames(botId),
        suggest: (principal, input) => runtime.suggestBot(input.name, principal.account),
        create: async (principal, input) => {
          ownerEffect('bot_create');
          const creation = input as CreateBotInput;
          const bot = runtime.createBot(creation, principal.account);
          runtime.heartbeats.seedOrientation([{ id: bot.id, account: principal.account }]);
          if (creation.greet === true) {
            await runtime.desks.ensure(bot.id, principal.account);
            void runtime
              .greetNewBot(bot.id, principal.account, {
                firstRun: creation.firstRun === true,
                hasCustomInstructions:
                  typeof creation.instructions === 'string' &&
                  creation.instructions.trim().length > 0,
              })
              .catch((error) =>
                runtime.store.log(
                  null,
                  'bot',
                  `Opening greeting skipped for ${bot.name}: ${(error as { message?: string })?.message ?? 'unknown error'}`,
                ),
              );
          }
          return { ...bot, ...resolveFace(bot.id, runtime.store.face(bot.id)) };
        },
        rename: (principal, botId, change) => {
          ownerEffect('preference', 'model', botId);
          const result = runtime.botNames.rename({ botId, ...change }, 'human');
          return {
            ...result,
            mentions: visibleMentions(runtime, privacy, principal.account, result.mentions),
          };
        },
        release: (_principal, botId, change) => {
          ownerEffect('preference', 'model', botId);
          return runtime.botNames.release({ botId, ...change }, 'human');
        },
        mentions: (principal, botId, formerName) => ({
          mentions: visibleMentions(
            runtime,
            privacy,
            principal.account,
            runtime.botNames.mentions(botId, formerName),
          ),
        }),
        applyMentions: (principal, botId, change) => {
          ownerEffect('preference', 'model', botId);
          const shown = visibleMentions(
            runtime,
            privacy,
            principal.account,
            runtime.botNames.mentions(botId, change.formerName),
          );
          if (
            change.items.some(
              (item) => !shown.some((m: Mention) => m.kind === item.kind && m.id === item.id),
            )
          )
            throw new Error(
              'A mention you reviewed can’t be updated here any more. Review the list again.',
            );
          const result = runtime.botNames.applyMentions({ botId, ...change }, 'human');
          return {
            ...result,
            mentions: visibleMentions(runtime, privacy, principal.account, result.mentions),
          };
        },
        setFace: (_principal, botId, face) => {
          ownerEffect('preference', 'face', botId);
          const {
            face: stored,
            faceCustom,
            auditId,
            revision,
          } = runtime.preferences.setFace({ botId, face }, 'human');
          return { face: stored, faceCustom, auditId, revision };
        },
        remove: (principal, botId, confirmName) =>
          runtime.deleteBot({ botId, confirmName, account: principal.account }),
        exportCopy: (principal, botId) => runtime.exportBot({ botId, account: principal.account }),
        clearConversation: (principal, botId, operationId) =>
          runtime.clearConversation({ botId, operationId, account: principal.account }),
        share: async (principal, botId, { person, shared, operationId }) => {
          if (!access?.people) throw new Error('Sharing needs signed-in accounts.');
          if (
            person === principal.account ||
            !access.people().some((candidate) => candidate.key === person)
          )
            throw new Error('Choose someone else in this workspace.');
          const result = privacy.share({
            subject: 'bot',
            id: botId,
            person,
            shared,
            actor: principal.account,
            actionId: operationId,
          });
          if (result.changed && !result.shared) await runtime.stopRequestsOf?.(person, { botId });
          return result;
        },
      })
    : null;
  const attentionApplication =
    privacy && runtime.attention
      ? createAttentionApplication({
          assertPrincipal,
          read: async (principal, selected, windowFirst) => {
            const attention = await accountAttention(
              principal.account,
              principal.accountId,
              selected,
              windowFirst,
            );
            return { ...attention, context: principal.context };
          },
          canSeeChat: (principal, chatId) => privacy.canSeeChat(principal.account, chatId),
          botOfChat,
          receipt: (principal, input) => {
            const saved = runtime.attention.read(principal.accountId, input);
            runtime.live?.attentionRead(principal.accountId, [...new Set(input.eventIds)]);
            return saved;
          },
          readThrough: (principal, { groups: shown = [], ...input }) => {
            const saved = runtime.attention.readThrough(
              principal.accountId,
              input,
              privacy.visible(principal.account),
            );
            const mine = new Set(
              (runtime.groups?.listFor(principal.account) ?? []).map((group) => group.id),
            );
            if (input.chatId === undefined)
              for (const mark of shown)
                if (mine.has(mark.groupId))
                  runtime.groups!.markRead(
                    mark.groupId,
                    principal.account,
                    Math.min(mark.through, runtime.groups!.lastMessageId(mark.groupId)),
                    Math.min(mark.replyAt, Date.now()),
                  );
            runtime.live?.attentionRead(principal.accountId);
            return saved;
          },
          seen: (principal, input) => {
            const result = runtime.attention.seeFailure(principal, input);
            if (result.saved) runtime.live?.attentionRead(principal.accountId);
            return result;
          },
          present: (principal, { chatId, viewId }) => {
            runtime.presence.report(principal.account, viewId, chatId, principal.context);
            return { saved: true };
          },
        })
      : null;
  const pushApplication = runtime.push
    ? createPushApplication({
        assertPrincipal,
        publicKey: () => runtime.push.publicKey(),
        subscribe: (principal, input, userAgent) =>
          runtime.push.subscribe(principal.account, principal.context, input, userAgent),
        unsubscribe: (principal, endpoint) => runtime.push.unsubscribe(principal.account, endpoint),
        test: (principal, endpoint) => {
          ownerEffect('inspect');
          return runtime.push.test(principal.account, endpoint);
        },
      })
    : null;
  if (runtime.push && access) {
    runtime.push.sessionActive = (context, account) => access.sessionActive(context, account);
    runtime.push.hasUnreadReplies = (account, chatId) => {
      const accountId = access.accountIdFor(account);
      if (!accountId) return false;
      return runtime.attention
        .unread(accountId)
        .some((event) => event.chatId === chatId && event.kind !== 'failure');
    };
  }
  if (runtime.apns && access) {
    runtime.apns.sessionActive = (context, account) => access.sessionActive(context, account);
    runtime.apns.badgeFor = async (account) => {
      const accountId = access.accountIdFor(account);
      if (!accountId) return 0;
      const attention = await accountAttention(account, accountId, null);
      const snapshot = await runtime.snapshot(null, account);
      const projected = filterSnapshot(snapshot, runtime, privacy, account, null) as Snapshot;
      return rosterSignals({
        items: attention.items,
        chats: projected.chats,
        bots: projected.bots,
        groups: runtime.groups?.listFor(account) ?? [],
      }).count;
    };
  }
  const botRosterApplication =
    runtime.botRoster && applicationReceipts
      ? createBotRosterApplication({
          assertPrincipal,
          canSeeBot: (account, botId) =>
            privacy.canSeeBot(account, botId) ||
            runtime.store
              .chats()
              .some(
                (chat) =>
                  chat.botId === botId &&
                  !privacy.isGroupChat(chat.id) &&
                  privacy.canSeeChat(account, chat.id),
              ),
          preferences: runtime.botRoster,
          receipts: applicationReceipts,
          changed: (account, botId, revision) =>
            runtime.events.publish(
              'bot.roster.changed',
              { botId, revision },
              { audience: [account] },
            ),
        })
      : null;
  const botNotificationsApplication = runtime.botNotifications
    ? createBotNotificationsApplication({
        assertPrincipal,
        canSeeBot: (account, botId) => privacy.canSeeBot(account, botId),
        update: (account, botId, muted) => {
          const result = runtime.botNotifications.update(account, botId, muted);
          runtime.events.publish(
            'settings.changed',
            { botId, key: 'notifications' },
            { audience: [account] },
          );
          return result;
        },
      })
    : null;
  const deviceApplication =
    runtime.devices && runtime.apns
      ? createDeviceApplication({
          assertPrincipal,
          available: () => runtime.apns.available,
          topic: () => runtime.apns.config?.topic ?? '',
          register: (principal, input) =>
            runtime.devices.register(principal.account, principal.context, input),
          list: (principal) => runtime.devices.list(principal.account),
          remove: (principal, id) => runtime.devices.remove(principal.account, id),
          test: (principal, id) => {
            ownerEffect('inspect');
            return runtime.apns.test(principal.account, id);
          },
          canSeeBot: (account, botId) => privacy.canSeeBot(account, botId),
          canSeeChat: (account, chatId) => privacy.canSeeChat(account, chatId),
          registerLiveActivity: (principal, input) => {
            const saved = runtime.liveActivities.register(
              principal.account,
              principal.context,
              input,
            );
            runtime.live.touch();
            return saved;
          },
          endLiveActivity: (principal, activityId) =>
            runtime.liveActivities.end(principal.account, activityId),
        })
      : null;
  const callsApplication = runtime.calls
    ? createCallsApplication({
        assertPrincipal,
        calls: runtime.calls,
        voice: runtime.voice ?? null,
        onVoiceChanged: (account, botId) =>
          runtime.events.publish(
            'settings.changed',
            { botId, key: 'voice' },
            { audience: [account] },
          ),
        canSeeBot: (account, botId) => privacy.canSeeBot(account, botId),
        canSeeChat: (account, chatId) => privacy.canSeeChat(account, chatId),
        botName: (botId) => runtime.store.bot(botId).name,
        ensureDeskChat: async (account, botId) => (await runtime.desks.ensure(botId, account)).id,
      })
    : null;
  const meetingsApplication = runtime.meetings
    ? createMeetingsApplication({
        assertPrincipal,
        meetings: runtime.meetings,
        canSeeBot: (account, botId) => privacy.canSeeBot(account, botId),
        botName: (botId) => runtime.store.bot(botId).name,
        ensureDeskChat: async (account, botId) => (await runtime.desks.ensure(botId, account)).id,
        transcribeAudio: runtime.voice
          ? async (principal, { bytes, type, chatId, botId, signal }) => {
              const out = await runtime.voice!.transcribe(principal.account, {
                bytes,
                type,
                provider: null,
                chatId,
                botId,
                signal,
              });
              if ('text' in out && typeof out.text === 'string') return { text: out.text };
              throw new Error(
                'Speech transcription requires a configured speech key in Settings → Voice.',
              );
            }
          : undefined,
        dispatchMeetingTurn: ({ account, chatId, meetingId, prompt, operationId }) => {
          void (async () => {
            try {
              const handle = await runtime.submit(chatId, prompt, `meeting:${operationId}`, null, {
                source: 'human',
                account,
              });
              await handle.wait();
              const view = await runtime.transcript(chatId);
              const latestReply = view.entries
                .flatMap((entry) => entry.model ?? [])
                .findLast((msg) => msg.role === 'assistant');
              const content = latestReply?.content;
              const text =
                typeof content === 'string'
                  ? content.trim()
                  : Array.isArray(content)
                    ? content
                        .filter(
                          (part) =>
                            typeof part === 'object' &&
                            part !== null &&
                            part.type === 'text' &&
                            typeof part.text === 'string',
                        )
                        .map((part) => part.text ?? '')
                        .join('\n')
                        .trim()
                    : '';
              runtime.meetings.markReady(account, meetingId, text || null);
            } catch (error) {
              runtime.meetings.markFailed(
                account,
                meetingId,
                error instanceof Error ? error.message : 'Could not process meeting notes.',
              );
            }
          })();
        },
      })
    : null;
  const peopleApplication = runtime.peopleGraph
    ? createPeopleApplication({
        assertPrincipal,
        people: runtime.peopleGraph,
      })
    : null;
  if (runtime.outboundPhone) {
    runtime.outboundPhone.onChanged = () => runtime.live.touch();
    runtime.outboundPhone.onCallFinished = (account, call) => {
      void runtime
        .submit(
          call.chatId,
          buildOutboundCallSummaryPrompt(call),
          `outbound-call:${call.id}`,
          null,
          { account },
        )
        .catch(() => {});
    };
  }
  const outboundPhoneApplication = runtime.outboundPhone
    ? createOutboundPhoneApplication({
        assertPrincipal,
        outboundPhone: runtime.outboundPhone,
        canSeeBot: (account, botId) => privacy.canSeeBot(account, botId),
      })
    : null;
  return {
    botApplication,
    attentionApplication,
    pushApplication,
    botRosterApplication,
    botNotificationsApplication,
    deviceApplication,
    callsApplication,
    meetingsApplication,
    peopleApplication,
    outboundPhoneApplication,
  };
}
