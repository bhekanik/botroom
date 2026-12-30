import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import type { Privacy } from '../../access/index.ts';
import { resolveBotAddressing } from '../../connectors/index.ts';
import type {
  SynthesizeWhatsAppVoiceNote,
  WhatsAppOwnerInboundEvent,
  WhatsAppService,
} from '../../connectors/index.ts';
import type { NativeAdmission, ResultLinks } from '../../conversation/index.ts';
import type { AttentionItem } from '../../notifications/index.ts';
import type { RunRow, Store } from '../../store/index.ts';
import type { TranscriptEntryLike } from '../../voice/index.ts';
import { openingLine, watchForAcknowledgement } from './whatsapp-acknowledgement.ts';
import { WhatsAppApprovalBridge } from './whatsapp-approvals.ts';
import {
  extractUnknownMention,
  suggestBotName,
  tryHandleWhatsAppCommand,
} from './whatsapp-commands.ts';
import { prepareWhatsAppMedia } from './whatsapp-media.ts';
import type { WhatsAppMediaDeps } from './whatsapp-media.ts';
import {
  aliasesByBot,
  botOriginUrl,
  createWhatsAppReplyDeliverer,
  friendlyWhatsAppError,
  isClosingRaceError,
  withQuotedContext,
} from './whatsapp-replies.ts';
import { whatsAppRequestId } from './whatsapp-voice-replies.ts';

type BotRecord = { id: string; name: string };
type Submission = {
  id: string;
  dream?: boolean;
  wait: (ctx: typeof BACKGROUND_CONTEXT) => Promise<unknown>;
};

export type WhatsAppInboundDeps = {
  whatsapp: WhatsAppService;
  store: {
    bots(): ReadonlyArray<BotRecord>;
    chat?: (chatId: string) => { id: string; botId: string; lineage: string[] };
    latestRun?: (chatId: string) => RunRow | null | undefined;
    slicesOf?: (rootRunId: string) => RunRow[];
    run?: (chatId: string) => RunRow | null | undefined;
    db: Store['db'];
    log: Store['log'];
    readLabels?: (rootRunId: string) => { confidentiality?: string } | null;
  };
  privacy: Pick<Privacy, 'canSeeBot' | 'ownsBot'>;
  desks: { ensure(botId: string, account: string): Promise<{ id: string }> };
  submit: (
    chatId: string,
    content: string,
    requestId: string,
    parentRun: null,
    options: {
      source: 'owner';
      words: 'person';
      account: string;
      attachmentIds?: string[];
      onAdmitted: (native: NativeAdmission) => void;
    },
  ) => Promise<Submission>;
  transcript: (chatId: string) => Promise<{ entries: TranscriptEntryLike[] }>;
  resultLinks?: Pick<ResultLinks, 'removals'>;
  voice?: WhatsAppMediaDeps['voice'];
  synthesizeVoiceNote?: SynthesizeWhatsAppVoiceNote | null;
  attachments?: WhatsAppMediaDeps['attachments'];
  attention?: { pending: () => AttentionItem[] };
  policy?: {
    decide: (
      request: { action: string; resource: string },
      principals: string[],
    ) => { decision: string };
    card: (id: string) => { id: string; fingerprint: string; status: string } | null;
    decideCard: (
      input: { id: string; fingerprint: string; decision: 'allow' | 'deny' },
      account?: string,
    ) => unknown;
  };
  execution?: {
    approval: (id: string) => { id: string; fingerprint: string; status: string } | null;
    decideApproval: (input: {
      id: string;
      fingerprint: string;
      decision: 'approve' | 'deny';
    }) => unknown;
  };
  interactions?: {
    question: (id: string) => {
      id: string;
      chatId: string;
      status: string;
      fingerprint: string;
      revision: number;
      step: number;
      questions: Array<{ question: string; options?: Array<string | { label?: string }> }>;
    } | null;
    updateQuestion: (input: {
      id: string;
      chatId: string;
      fingerprint: string;
      expectedRevision: number;
      action: 'answer' | 'cancel';
      answer?: string;
    }) => unknown;
  };
  automation?: {
    decide: (id: string, approved: boolean, account: string) => unknown;
    decideChanges: (input: { id: string; approved: boolean; account: string }) => unknown;
  };
  stopTree?: (chatId: string) => Promise<unknown> | unknown;
  wakeContinuations?: () => void;
  publicOrigin: () => string | null;
  now?: () => number;
  acknowledgementPollMs?: number;
  typingRefreshMs?: number;
  multiSlicePollMs?: number;
  multiSliceMaxWaitMs?: number;
  continuationWaitMs?: number;
};

const ACKNOWLEDGEMENT_POLL_MS = 1_000;
const TYPING_REFRESH_MS = 10_000;
const MULTI_SLICE_POLL_MS = 300;
const MULTI_SLICE_MAX_WAIT_MS = 5 * 60_000;
const CONTINUATION_WAIT_MS = 90_000;

export function routeWhatsAppBot(
  deps: Pick<WhatsAppInboundDeps, 'whatsapp' | 'store' | 'privacy'>,
  event: WhatsAppOwnerInboundEvent,
): { bot: BotRecord; text: string; explicit: boolean } | null {
  const visible = deps.store
    .bots()
    .filter((bot) => deps.privacy.canSeeBot(event.account, bot.id))
    .map((bot) => ({ id: bot.id, name: bot.name }));
  if (!visible.length) return null;
  const byId = new Map(visible.map((bot) => [bot.id, bot]));

  const aliases = aliasesByBot(deps.store);
  const addressed = resolveBotAddressing(
    event.text,
    visible.map((bot) => ({ id: bot.id, names: [bot.name, ...(aliases.get(bot.id) ?? [])] })),
  );
  if (addressed && byId.has(addressed.botId)) {
    return { bot: byId.get(addressed.botId)!, text: addressed.text, explicit: true };
  }

  if (event.quotedMessageId) {
    const quoted = deps.whatsapp.findMessage(event.account, event.quotedMessageId);
    if (quoted?.botId && byId.has(quoted.botId)) {
      return { bot: byId.get(quoted.botId)!, text: event.text, explicit: false };
    }
  }

  const defaultBotId = deps.whatsapp.defaultBotIdOf(event.account);
  if (defaultBotId && byId.has(defaultBotId)) {
    return { bot: byId.get(defaultBotId)!, text: event.text, explicit: false };
  }

  const latestBotId = deps.whatsapp.latestBotId(event.account);
  if (latestBotId && byId.has(latestBotId)) {
    return { bot: byId.get(latestBotId)!, text: event.text, explicit: false };
  }

  const owned = visible.find((bot) => deps.privacy.ownsBot(event.account, bot.id));
  return { bot: owned ?? visible[0]!, text: event.text, explicit: false };
}

export function wireWhatsAppInbound(deps: WhatsAppInboundDeps): void {
  const {
    whatsapp,
    store,
    desks,
    submit,
    transcript,
    resultLinks,
    publicOrigin,
    now = Date.now,
    acknowledgementPollMs = ACKNOWLEDGEMENT_POLL_MS,
    typingRefreshMs = TYPING_REFRESH_MS,
    multiSlicePollMs = MULTI_SLICE_POLL_MS,
    multiSliceMaxWaitMs = MULTI_SLICE_MAX_WAIT_MS,
    continuationWaitMs = CONTINUATION_WAIT_MS,
  } = deps;

  const botUrl = (botId: string) => botOriginUrl(publicOrigin(), botId);
  const approvals = new WhatsAppApprovalBridge({
    whatsapp,
    store,
    privacy: deps.privacy,
    attention: deps.attention,
    policy: deps.policy,
    execution: deps.execution,
    interactions: deps.interactions,
    automation: deps.automation,
    wakeContinuations: deps.wakeContinuations,
    botUrl,
  });
  const deliverer = createWhatsAppReplyDeliverer({
    whatsapp,
    store,
    transcript,
    resultLinks,
    synthesizeVoiceNote: deps.synthesizeVoiceNote,
    approvals,
    botUrl,
    now,
    multiSlicePollMs,
    multiSliceMaxWaitMs,
    continuationWaitMs,
  });

  whatsapp.setInboundHandler(async (event) => {
    const reactionTarget = event.senderJid
      ? { jid: event.senderJid, waMessageId: event.waMessageId }
      : null;
    const react = (emoji: string) => {
      if (!reactionTarget) return;
      void whatsapp.sendReaction(event.account, reactionTarget, emoji).catch(() => {});
    };

    const routed = routeWhatsAppBot(deps, event);
    const commandHandled = await tryHandleWhatsAppCommand(
      {
        whatsapp,
        store,
        privacy: deps.privacy,
        desks,
        stopTree: deps.stopTree,
        approvals,
        aliasesByBot: () => aliasesByBot(store),
        botUrl,
      },
      event,
      routed?.bot ?? null,
    );
    if (commandHandled) {
      react('✅');
      return;
    }

    if (!routed) {
      await whatsapp.sendToOwner(event.account, {
        message: 'No bot is available for your account yet. Create a bot in Botroom first.',
        priority: 'reply',
        includeLink: false,
      });
      return;
    }

    if (!routed.explicit) {
      const unknownMention = extractUnknownMention(event.text);
      if (unknownMention) {
        const visible = store
          .bots()
          .filter((bot) => deps.privacy.canSeeBot(event.account, bot.id))
          .map((bot) => ({ id: bot.id, name: bot.name }));
        const suggestion = suggestBotName(unknownMention, visible, aliasesByBot(store));
        if (suggestion) {
          await whatsapp.sendToOwner(event.account, {
            message: `I couldn’t find a bot named @${unknownMention}. Did you mean *@${suggestion}*? Send */bots* to see all bots.`,
            priority: 'reply',
            includeLink: false,
          });
          return;
        }
      }
    }

    const { bot, text } = routed;
    const chat = await desks.ensure(bot.id, event.account);

    if (!event.media) {
      const handledCard = await approvals.tryHandleReply(event, {
        routedChatId: chat.id,
        onContinued: deliverer.watchContinuation,
      });
      if (handledCard) {
        react('✅');
        return;
      }
    }

    whatsapp.recordInboundRouting(event.account, event.waMessageId, bot.id, chat.id);
    const chatUrl = botUrl(bot.id);
    const startedAt = now();
    react('👀');

    const preparedMedia = await prepareWhatsAppMedia(
      {
        voice: deps.voice,
        attachments: deps.attachments,
        policy: deps.policy,
        chatPrincipals: store.chat
          ? (chatId, botId) => [...store.chat!(chatId).lineage, botId]
          : undefined,
        log: (chatId, kind, msg) => store.log(chatId, kind, msg),
      },
      { account: event.account, chatId: chat.id, botId: bot.id, text, media: event.media },
    );
    if (preparedMedia.kind === 'reply') {
      await whatsapp.sendToOwner(event.account, {
        message: preparedMedia.message,
        botId: bot.id,
        botName: bot.name,
        chatId: chat.id,
        includeLink: false,
        priority: 'reply',
      });
      react('❌');
      return;
    }

    const preAskKeys = new Set(approvals.listPending(event.account, chat.id).map((ask) => ask.key));
    const refreshTyping = () => whatsapp.setPresence(event.account, 'composing').catch(() => {});
    await whatsapp.beginTyping(event.account).catch(() => {});
    const typingTimer = setInterval(() => void refreshTyping(), typingRefreshMs);
    let acknowledgement: ReturnType<typeof watchForAcknowledgement> | null = null;
    const settleAcknowledgement = async () => {
      clearInterval(typingTimer);
      return (await acknowledgement?.stop()) ?? null;
    };

    const voiceNote = event.media?.kind === 'audio';
    const requestId = whatsAppRequestId(event.waMessageId, voiceNote);
    const admitted: { kind?: string; runId?: string; rootRunId?: string } = {};
    const submitOnce = async (submissionId: string) => {
      const content = withQuotedContext(preparedMedia.text, event.quotedText);
      return submit(chat.id, content, submissionId, null, {
        source: 'owner',
        words: 'person',
        account: event.account,
        ...(preparedMedia.attachmentIds.length
          ? { attachmentIds: preparedMedia.attachmentIds }
          : {}),
        onAdmitted: (native) => {
          admitted.kind = native.kind;
          if (native.kind === 'run') {
            admitted.runId = native.runId;
            admitted.rootRunId = native.rootRunId;
          }
        },
      });
    };

    try {
      let accepted: Submission;
      try {
        accepted = await submitOnce(requestId);
      } catch (firstError) {
        if (!isClosingRaceError(firstError)) throw firstError;
        await new Promise((resolve) => setTimeout(resolve, 300));
        accepted = await submitOnce(`${requestId}-retry`);
      }
      const { runId, rootRunId: openedRunId } = admitted;
      if (runId && runId === openedRunId) {
        acknowledgement = watchForAcknowledgement({
          pollMs: acknowledgementPollMs,
          read: async () => {
            const line = openingLine((await transcript(chat.id)).entries, runId);
            return store.readLabels?.(runId)?.confidentiality === 'secret' ? null : line;
          },
          send: async (message) => {
            await whatsapp.sendToOwner(event.account, {
              message,
              botId: bot.id,
              botName: bot.name,
              priority: 'ack',
              includeLink: false,
            });
            await refreshTyping();
          },
          failed: (error) =>
            store.log(
              chat.id,
              'whatsapp',
              `WhatsApp acknowledgement was not sent: ${error instanceof Error ? error.message : String(error)}`,
            ),
        });
      }
      await accepted.wait(BACKGROUND_CONTEXT);
      const acknowledged = await settleAcknowledgement();

      if (accepted.dream || admitted.kind === 'dream') {
        await whatsapp.sendToOwner(event.account, {
          message: `Memory update finished for ${bot.name}.`,
          botId: bot.id,
          botName: bot.name,
          chatId: chat.id,
          includeLink: false,
          priority: 'reply',
        });
        react('✅');
        return;
      }

      const effectiveRunId = admitted.runId ?? accepted.id;
      const rootRunId = admitted.rootRunId ?? effectiveRunId;
      const sliceIds = await deliverer.waitForRootSettle(
        event.account,
        chat.id,
        rootRunId,
        preAskKeys,
      );
      await deliverer.deliverRunReply({
        account: event.account,
        chatId: chat.id,
        bot,
        rootRunId,
        primaryRunId: effectiveRunId,
        sliceIds,
        startedAt,
        preAskKeys,
        voiceNote,
        acknowledgement: acknowledged,
      });
      react('✅');
    } catch (error) {
      await settleAcknowledgement();
      const reason = error instanceof Error ? error.message : String(error);
      store.log(chat.id, 'whatsapp', `Inbound WhatsApp turn failed: ${reason}`);
      react('❌');
      await whatsapp
        .sendToOwner(event.account, {
          message: friendlyWhatsAppError(bot.name, error),
          botId: bot.id,
          botName: bot.name,
          chatId: chat.id,
          chatUrl,
          includeLink: Boolean(chatUrl),
          runId: admitted.runId ?? null,
          priority: 'reply',
        })
        .catch(() => {});
    } finally {
      await whatsapp.endTyping(event.account).catch(() => {});
    }
  });
}
