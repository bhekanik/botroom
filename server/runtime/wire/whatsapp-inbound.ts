import type { Privacy } from '../../access/index.ts';
import { BOT_POLL, runOfMark, toWhatsAppJid } from '../../connectors/index.ts';
import type {
  SynthesizeWhatsAppVoiceNote,
  WhatsAppOwnerAction,
  WhatsAppOwnerInboundEvent,
  WhatsAppQuote,
  WhatsAppService,
} from '../../connectors/index.ts';
import type { ResultLinks } from '../../conversation/index.ts';
import type { RunRow, Store } from '../../store/index.ts';
import { KeyedLock } from '../../store/index.ts';
import { WhatsAppApprovalBridge } from './whatsapp-approvals.ts';
import type { AskContinued, WhatsAppApprovalsDeps } from './whatsapp-approvals-deps.ts';
import { createBursts } from './whatsapp-burst.ts';
import type { BurstTiming } from './whatsapp-burst.ts';
import { misspelledBot, tryHandleWhatsAppCommand } from './whatsapp-commands.ts';
import { createWhatsAppCorrections } from './whatsapp-corrections.ts';
import { createWhatsAppFollower, latestJournalSeq } from './whatsapp-follower.ts';
import { readWhatsAppItem } from './whatsapp-media.ts';
import type { WhatsAppItem, WhatsAppMediaDeps } from './whatsapp-media.ts';
import { aliasesByBot, botOriginUrl, createWhatsAppReplyDeliverer } from './whatsapp-replies.ts';
import { precedingArrival, readAll } from './whatsapp-arrivals.ts';
import type { Arrival } from './whatsapp-arrivals.ts';
import { addressedBot, groupByBot, routeWhatsAppBot, visibleBots } from './whatsapp-routing.ts';
import type { BotRecord } from './whatsapp-routing.ts';
import {
  describeStored,
  originalId,
  readStored,
  storedMessage,
  VOTE_ID,
  wordsOf,
  keepWords,
  NOTE_ID,
} from './whatsapp-stored.ts';
import { friendlyWhatsAppError, isOffline } from './whatsapp-send-errors.ts';
import { ageLabel, createWhatsAppTurns } from './whatsapp-turns.ts';
import type { SubmitWhatsAppTurn, WhatsAppTurnsDeps } from './whatsapp-turns.ts';

export type WhatsAppInboundDeps = Pick<
  WhatsAppApprovalsDeps,
  'attention' | 'execution' | 'interactions' | 'automation' | 'wakeContinuations'
> & {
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
  submit: SubmitWhatsAppTurn;
  transcript: WhatsAppTurnsDeps['transcript'];
  resultLinks?: Pick<ResultLinks, 'removals'>;
  voice?: WhatsAppMediaDeps['voice'];
  reader?: WhatsAppMediaDeps['reader'];
  synthesizeVoiceNote?: SynthesizeWhatsAppVoiceNote | null;
  attachments?: WhatsAppMediaDeps['attachments'];
  policy?: NonNullable<WhatsAppApprovalsDeps['policy']> & NonNullable<WhatsAppMediaDeps['policy']>;
  stopTree?: (chatId: string) => Promise<unknown> | unknown;
  progress?: (chatId: string, runId: string) => string | null;
  muted?: (account: string, botId: string) => boolean;
  runFailure?: (runId: string) => { kind: string } | null | undefined;
  stillWorking?: (rootRunId: string, chatId: string) => boolean;
  publicOrigin: () => string | null;
  now?: () => number;
  burst?: BurstTiming;
  acknowledgementPollMs?: number;
  progressMs?: number;
  typingRefreshMs?: number;
  multiSlicePollMs?: number;
  multiSliceMaxWaitMs?: number;
  unansweredAfterMs?: number;
};

const TOO_LATE_MS = 12 * 60 * 60_000;
const CALL_NOTICE_MS = 2 * 60_000;
const LATE_NOTICE_MS = 60_000;
const MAX_START_ATTEMPTS = 3;

export function wireWhatsAppInbound(deps: WhatsAppInboundDeps): void {
  const { whatsapp, store, desks, privacy, now = Date.now } = deps;
  const turnStore = whatsapp.store;
  const botUrl = (botId: string) => botOriginUrl(deps.publicOrigin(), botId);
  const handling = new Set<string>();
  const arrivals = new KeyedLock();
  const calledAt = new Map<string, number>();
  const routing = { whatsapp, store, privacy };
  const lateNoticeAt = new Map<string, number>();
  const reading = new Map<string, Arrival>();
  const failedStarts = new Map<string, number>();
  const keyOf = (account: string, waMessageId: string) => `${account}:${waMessageId}`;
  const say = (account: string, message: string, quote: WhatsAppQuote | null = null) =>
    whatsapp.sendToOwner(account, {
      message,
      quote,
      priority: 'reply',
      includeLink: false,
    });

  const approvals = new WhatsAppApprovalBridge({
    whatsapp,
    store,
    privacy,
    attention: deps.attention,
    policy: deps.policy,
    execution: deps.execution,
    interactions: deps.interactions,
    automation: deps.automation,
    wakeContinuations: deps.wakeContinuations,
    now,
    botUrl,
  });
  const deliverer = createWhatsAppReplyDeliverer({
    whatsapp,
    store,
    transcript: deps.transcript,
    resultLinks: deps.resultLinks,
    synthesizeVoiceNote: deps.synthesizeVoiceNote,
    approvals,
    botUrl,
    now,
    multiSlicePollMs: deps.multiSlicePollMs ?? 300,
    multiSliceMaxWaitMs: deps.multiSliceMaxWaitMs ?? 30 * 60_000,
  });
  const media: WhatsAppMediaDeps = {
    voice: deps.voice,
    attachments: deps.attachments,
    policy: deps.policy,
    reader: deps.reader,
    chatPrincipals: store.chat
      ? (chatId, botId) => [...store.chat!(chatId).lineage, botId]
      : undefined,
    log: (chatId, kind, message) => store.log(chatId, kind, message),
  };

  const storedOf = (account: string, waMessageId: string) =>
    readStored(turnStore.turn(account, waMessageId)?.body);

  function react(account: string, waMessageId: string, emoji: string): void {
    if (VOTE_ID.test(waMessageId) || NOTE_ID.test(waMessageId)) return;
    const target = originalId(waMessageId);
    const owner = whatsapp.ownerPhoneOf(account);
    const jid = storedOf(account, waMessageId)?.jid || (owner ? toWhatsAppJid(owner) : null);
    if (jid)
      void whatsapp.sendReaction(account, { jid, waMessageId: target }, emoji).catch(() => {});
  }

  function finish(account: string, waMessageIds: readonly string[]): void {
    for (const waMessageId of waMessageIds) {
      turnStore.finishTurn(account, waMessageId, now());
      const key = keyOf(account, waMessageId);
      handling.delete(key);
      failedStarts.delete(key);
      reading.get(key)?.drop();
      reading.delete(key);
    }
  }

  function quoteFor(account: string, waMessageId: string): WhatsAppQuote | null {
    const target = originalId(waMessageId);
    const stored = VOTE_ID.test(waMessageId) ? null : storedOf(account, target);
    return stored && !stored.deleted
      ? {
          waMessageId: target,
          text: describeStored(stored),
        }
      : null;
  }

  function quotedText(account: string, waMessageId: string): string | null {
    const stored = storedOf(account, waMessageId);
    if (stored) return wordsOf(stored);
    const message = whatsapp.findMessage(account, waMessageId);
    if (!message?.chatId || !message.runId) return null;
    const row = store.db
      .prepare(
        "SELECT payloadJson FROM journal_entries WHERE chatId=? AND runId=? AND kind='message' AND authorKind='bot' ORDER BY seq DESC LIMIT 1",
      )
      .get(message.chatId, runOfMark(message.runId)) as { payloadJson: string } | undefined;
    const { text } = row ? (JSON.parse(row.payloadJson) as { text?: unknown }) : {};
    return typeof text === 'string' ? text : null;
  }

  async function giveBack(account: string, waMessageId: string, error: unknown): Promise<void> {
    const key = keyOf(account, waMessageId);
    handling.delete(key);
    reading.delete(key);
    if (isOffline(error)) return;
    const tried = (failedStarts.get(key) ?? 0) + 1;
    failedStarts.set(key, tried);
    if (tried < MAX_START_ATTEMPTS) return;
    const words = friendlyWhatsAppError('Botroom', error);
    await say(account, words, quoteFor(account, waMessageId)).catch((failed: unknown) => {
      if (isOffline(failed)) throw failed;
    });
    finish(account, [waMessageId]);
    react(account, waMessageId, '❌');
  }

  const turns = createWhatsAppTurns({
    whatsapp,
    store,
    desks,
    submit: deps.submit,
    transcript: deps.transcript,
    media,
    approvals,
    deliverer,
    progress: deps.progress ?? (() => null),
    botUrl,
    quotedText,
    quoteFor,
    react,
    finish,
    release: (account, waMessageIds) => {
      for (const waMessageId of waMessageIds) {
        handling.delete(keyOf(account, waMessageId));
        reading.delete(keyOf(account, waMessageId));
      }
    },
    stopTree: deps.stopTree,
    now,
    acknowledgementPollMs: deps.acknowledgementPollMs ?? 1_000,
    progressMs: deps.progressMs ?? 15_000,
    typingRefreshMs: deps.typingRefreshMs ?? 10_000,
  });

  const continued = ({ account, chatId, botId }: AskContinued) => {
    turnStore.follow(account, chatId, botId, latestJournalSeq(store.db, chatId), now());
    void whatsapp.setPresence(account, 'composing').catch(() => {});
  };

  const commandDeps = {
    whatsapp,
    store,
    privacy,
    desks,
    approvals,
    aliasesByBot: () => aliasesByBot(store),
    canStop: Boolean(deps.stopTree),
    waitingOn: (account: string, botId: string) => unstarted(account, botId).length > 0,
    stopBot,
  };

  const beingRead = (account: string) =>
    [...reading.values()].filter(({ event }) => event.account === account);

  const unstarted = (account: string, botId: string): string[] =>
    beingRead(account)
      .map(({ event }) => event.waMessageId)
      .concat(corrections.held(account).map((turn) => turn.waMessageId))
      .filter((waMessageId) => turnStore.turn(account, waMessageId)?.botId === botId);

  const precededBy = (account: string) =>
    precedingArrival(whatsapp, account, bursts.waiting(account), beingRead(account));

  async function stopBot(account: string, botId: string): Promise<boolean> {
    const { id: chatId } = await desks.ensure(botId, account);
    const waiting = unstarted(account, botId);
    finish(account, waiting);
    for (const waMessageId of waiting) react(account, waMessageId, '⏹️');
    const latest = store.latestRun?.(chatId);
    const working =
      turnStore.openTurns(account, 'working').some((turn) => turn.botId === botId) ||
      latest?.status === 'running' ||
      Boolean(latest && deps.stillWorking?.(latest.rootRunId, chatId));
    if (working) await deps.stopTree?.(chatId);
    return working || waiting.length > 0;
  }

  async function flush(account: string, burst: Arrival[]): Promise<void> {
    if (!burst.length) return;
    const placed = await readAll(burst, (id) => turnStore.isFinished(account, id));
    for (const { item } of placed) keepWords(turnStore, account, item);
    const groups = groupByBot(routing, account, placed);
    for (const { bot, items } of groups)
      for (const { event } of items) turnStore.routeTurn(account, event.waMessageId, bot.id);
    for (const { bot, items: own } of groups) {
      const chat = await desks.ensure(bot.id, account);
      const [only] = own;
      if (own.length === 1 && only!.spoken) {
        const event = { ...only!.event, text: only!.words };
        const options = {
          routedChatId: chat.id,
          spoken: true,
          onContinued: continued,
        };
        if (await approvals.tryHandleReply(event, options)) {
          finish(account, [event.waMessageId]);
          react(account, event.waMessageId, '✅');
          continue;
        }
      }
      await turns.start(account, bot, chat.id, own);
      for (const { event } of own) reading.delete(keyOf(account, event.waMessageId));
    }
  }

  const bursts = createBursts<Arrival>(
    deps.burst ?? { quietMs: 1_200, mediaQuietMs: 2_500, maxMs: 10_000 },
    flush,
    (error, account, burst) => {
      const detail = error instanceof Error ? error.message : String(error);
      store.log(null, 'whatsapp', `WhatsApp messages were not handled: ${detail}`);
      for (const { event } of burst)
        void giveBack(account, event.waMessageId, error).catch(() => {});
    },
  );

  async function answerDirectly(
    event: WhatsAppOwnerInboundEvent,
  ): Promise<{ emoji: string } | Arrival['target']> {
    const { account } = event;
    const before = precededBy(account);
    const companion = before && turnStore.turn(account, before.event.waMessageId)?.botId;
    const routed = routeWhatsAppBot(routing, event, companion);
    if (routed) turnStore.routeTurn(account, event.waMessageId, routed.bot.id);
    if (!event.media && !event.forBot) {
      const working =
        [...reading.values()].some((arrival) => arrival.event.account === account) ||
        turnStore.openTurns(account, 'working').length > 0 ||
        corrections.held(account).length > 0;
      if (/^stop[.!]?$/i.test(event.text) && working && !event.quotedMessageId) {
        await tryHandleWhatsAppCommand(
          commandDeps,
          { ...event, text: '/stop' },
          routed?.bot ?? null,
        );
        return { emoji: '✅' };
      }
      if (await tryHandleWhatsAppCommand(commandDeps, event, routed?.bot ?? null))
        return { emoji: '✅' };
    }
    if (!routed) {
      await say(
        account,
        'No bot is available for your account yet. Create a bot in Botroom first.',
      );
      return { emoji: '❌' };
    }
    const misspelled = routed.explicit || event.media ? null : misspelledBot(routing, event);
    if (misspelled) {
      await say(account, misspelled);
      return { emoji: '❌' };
    }
    const chat = await desks.ensure(routed.bot.id, account);
    const options = {
      routedChatId: chat.id,
      onContinued: continued,
    };
    if (!event.media && !event.forBot && (await approvals.tryHandleReply(event, options)))
      return { emoji: '✅' };
    return { botId: routed.bot.id, chatId: chat.id };
  }

  async function arrive(
    event: WhatsAppOwnerInboundEvent,
    botId: string | null = null,
  ): Promise<void> {
    const { account, waMessageId } = event;
    const key = keyOf(account, waMessageId);
    if (handling.has(key) || turnStore.isFinished(account, waMessageId)) return;
    handling.add(key);
    const sentAt = event.sentAt ?? now();
    turnStore.openTurn(account, waMessageId, JSON.stringify(storedMessage(event)), sentAt, now());
    if (botId) turnStore.routeTurn(account, waMessageId, botId);
    let target: Arrival['target'];
    try {
      if (now() - sentAt > TOO_LATE_MS) {
        if (now() - (lateNoticeAt.get(account) ?? -Infinity) > LATE_NOTICE_MS) {
          await say(
            account,
            `WhatsApp delivered this ${ageLabel(now() - sentAt)} late, so I have not acted on it. I mark every message like this with ❌. Send it again if you still want it.`,
            quoteFor(account, waMessageId),
          );
          lateNoticeAt.set(account, now());
        }
        react(account, waMessageId, '❌');
        finish(account, [waMessageId]);
        return;
      }
      const answered = await answerDirectly(event);
      if ('emoji' in answered) {
        finish(account, [waMessageId]);
        react(account, waMessageId, answered.emoji);
        return;
      }
      target = answered;
    } catch (error) {
      await giveBack(account, waMessageId, error);
      throw error;
    }
    if (!bursts.waiting(account).length) react(account, waMessageId, '👀');
    let drop = () => {};
    const dropped = new Promise<null>((resolve) => (drop = () => resolve(null)));
    const item = readWhatsAppItem(media, event, target);
    const arrival: Arrival = {
      event,
      target,
      item,
      dropped,
      drop,
      follows: botId || event.forBot ? null : precededBy(account),
      carried: null,
      botId: null,
      arrivedAt: now(),
      sealed: false,
    };
    reading.set(key, arrival);
    bursts.add(account, arrival, Boolean(event.media));
  }

  const corrections = createWhatsAppCorrections({
    whatsapp,
    db: store.db,
    arrive,
    reread: (account, targetId, text) => {
      const waiting = reading.get(keyOf(account, targetId));
      if (!waiting || waiting.sealed) return false;
      const event = { ...waiting.event, text };
      Object.assign(waiting, { event, item: readWhatsAppItem(media, event, waiting.target) });
      return true;
    },
    misspelled: (account, text) => misspelledBot(routing, { account, text }),
    isReading: (account, waMessageId) => reading.get(keyOf(account, waMessageId))?.sealed === false,
    addressed: (account, text) => addressedBot(routing, account, text),
    reroute: (event) => {
      turnStore.routeTurn(event.account, event.waMessageId, null);
      const route = routeWhatsAppBot(routing, event);
      turnStore.routeTurn(event.account, event.waMessageId, route?.bot.id ?? null);
    },
    isHandled: (account, waMessageId) => handling.has(keyOf(account, waMessageId)),
    inTurn: (account, run) => arrivals.run(account, run),
    stopTree: deps.stopTree,
    finish,
    react,
    quoteFor,
    say,
    now,
  });

  async function handleAction(action: WhatsAppOwnerAction): Promise<void> {
    const { account } = action;
    if (action.kind === 'reaction') {
      if (action.emoji)
        await approvals.tryReaction(account, action.targetId, action.emoji, continued);
    } else if (action.kind === 'vote') {
      if (!action.options.length) return;
      const poll = turnStore.ask(account, action.targetId);
      if (poll?.askKey.startsWith(BOT_POLL)) {
        await corrections.vote(action, poll.body);
        return;
      }
      const handled = await approvals.tryVote(account, action.targetId, action.options, continued);
      if (!handled && approvals.isAskMessage(account, action.targetId))
        await say(account, 'That question is already settled, so nothing changed.');
    } else if (action.kind === 'edit') await corrections.edit(action);
    else if (action.kind === 'delete') await corrections.remove(action);
    else if (now() - (calledAt.get(account) ?? -Infinity) > CALL_NOTICE_MS) {
      calledAt.set(account, now());
      await say(account, 'I can’t take calls on WhatsApp. Send a voice note and I’ll talk back.');
    }
  }

  whatsapp.setInboundHandler((event) => arrivals.run(event.account, () => arrive(event)));
  whatsapp.setActionHandler((action) => arrivals.run(action.account, () => handleAction(action)));
  whatsapp.setFollower(
    createWhatsAppFollower({
      whatsapp,
      store,
      approvals,
      deliverer,
      botName: (account, botId) =>
        visibleBots({ store, privacy }, account).find((bot) => bot.id === botId)?.name ?? null,
      muted: deps.muted ?? (() => false),
      runFailure: deps.runFailure ?? (() => null),
      stillWorking: deps.stillWorking ?? (() => false),
      inFlight: turns.inFlight,
      botUrl,
      quoteFor,
      react,
      recover: corrections.recover,
      finish,
      now,
      unansweredAfterMs: deps.unansweredAfterMs ?? 45_000,
    }),
  );
}
