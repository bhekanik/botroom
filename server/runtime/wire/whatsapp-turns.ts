import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { acknowledgementMark } from '../../connectors/index.ts';
import type { WhatsAppQuote, WhatsAppService } from '../../connectors/index.ts';
import { FILE_LIMITS } from '../../conversation/index.ts';
import type { NativeAdmission } from '../../conversation/index.ts';
import type { Store } from '../../store/index.ts';
import type { TranscriptEntryLike } from '../../voice/index.ts';
import { openingLine, watchForAcknowledgement } from './whatsapp-acknowledgement.ts';
import type { WhatsAppApprovalBridge } from './whatsapp-approvals.ts';
import { latestJournalSeq } from './whatsapp-follower.ts';
import { attachWhatsAppFiles } from './whatsapp-media.ts';
import type { WhatsAppItem, WhatsAppMediaDeps } from './whatsapp-media.ts';
import { isClosingRaceError, withQuotedContext } from './whatsapp-replies.ts';
import type { createWhatsAppReplyDeliverer } from './whatsapp-replies.ts';
import type { BotRecord } from './whatsapp-routing.ts';
import { NOTE_ID, originalId } from './whatsapp-stored.ts';
import { friendlyWhatsAppError, isRetryableSend, isStopped } from './whatsapp-send-errors.ts';
import { whatsAppRequestId } from './whatsapp-voice-replies.ts';

export type WhatsAppSubmission = {
  id: string;
  dream?: boolean;
  wait: (ctx: typeof BACKGROUND_CONTEXT) => Promise<unknown>;
};

export type SubmitWhatsAppTurn = (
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
) => Promise<WhatsAppSubmission>;

export type WhatsAppTurnsDeps = {
  whatsapp: WhatsAppService;
  store: {
    db: Store['db'];
    log: Store['log'];
    run?: (chatId: string) => { id: string } | null | undefined;
    readLabels?: (rootRunId: string) => { confidentiality?: string } | null;
  };
  desks: { ensure(botId: string, account: string): Promise<{ id: string }> };
  submit: SubmitWhatsAppTurn;
  transcript: (chatId: string) => Promise<{ entries: TranscriptEntryLike[] }>;
  media: WhatsAppMediaDeps;
  approvals: WhatsAppApprovalBridge;
  deliverer: ReturnType<typeof createWhatsAppReplyDeliverer>;
  progress: (chatId: string, runId: string) => string | null;
  botUrl: (botId: string) => string | null;
  quotedText: (account: string, waMessageId: string) => string | null;
  quoteFor: (account: string, waMessageId: string) => WhatsAppQuote | null;
  react: (account: string, waMessageId: string, emoji: string) => void;
  finish: (account: string, waMessageIds: readonly string[]) => void;
  stopTree?: (chatId: string) => Promise<unknown> | unknown;
  release: (account: string, waMessageIds: readonly string[]) => void;
  now: () => number;
  acknowledgementPollMs: number;
  progressMs: number;
  typingRefreshMs: number;
};

type Turn = {
  account: string;
  bot: BotRecord;
  chatId: string;
  requestId: string;
  ids: string[];
  spoken: boolean;
  startedAt: number;
  preAskKeys: ReadonlySet<string>;
};
type Admitted = { kind?: string; runId?: string; rootRunId?: string };
type Flight = { open: boolean; turns: Turn[]; done: Promise<void> };

const LATE_AFTER_MS = 15 * 60_000;
const QUOTE_AFTER_MS = 2 * 60_000;
const PROGRESS_EDIT_WINDOW_MS = 14 * 60_000;

export function ageLabel(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? '1 hour' : `${hours} hours`;
}

export function createWhatsAppTurns(deps: WhatsAppTurnsDeps) {
  const { whatsapp, store, transcript, approvals, deliverer, now } = deps;
  const flights = new Map<string, Flight>();

  function wordsOf(item: WhatsAppItem): string {
    const { event } = item;
    const sentAt = event.sentAt ?? now();
    const notes = [
      now() - sentAt > LATE_AFTER_MS
        ? `[Sent ${ageLabel(now() - sentAt)} ago; WhatsApp delivered it late]`
        : null,
      event.forwarded ? '[Forwarded message, not my own words]' : null,
    ].filter(Boolean);
    const quoted =
      event.quotedText?.trim() ||
      (event.quotedMessageId ? deps.quotedText(event.account, event.quotedMessageId) : null);
    return withQuotedContext([...notes, item.text].join('\n'), quoted);
  }

  const isDropped = (item: WhatsAppItem) =>
    whatsapp.store.isFinished(item.event.account, item.event.waMessageId);

  const secret = (runId: string) => store.readLabels?.(runId)?.confidentiality === 'secret';

  function showWork(turn: Turn, runId: string) {
    const { account, bot, chatId } = turn;
    let line: { id: string; text: string; sentAt: number } | null = null;
    let shown = '';
    const acknowledgement = watchForAcknowledgement({
      pollMs: deps.acknowledgementPollMs,
      read: async () => {
        const text = openingLine((await transcript(chatId)).entries, runId);
        return secret(runId) ? null : text;
      },
      send: async (message) => {
        const receipt = await whatsapp.sendToOwner(account, {
          message,
          botId: bot.id,
          botName: bot.name,
          runId: acknowledgementMark(runId, message),
          priority: 'ack',
          includeLink: false,
        });
        const id = receipt.messageIds[0];
        if (id) line = { id, text: message, sentAt: now() };
        await whatsapp.setPresence(account, 'composing').catch(() => {});
      },
      failed: (error) =>
        store.log(
          chatId,
          'whatsapp',
          `WhatsApp acknowledgement was not sent: ${error instanceof Error ? error.message : String(error)}`,
        ),
    });
    const edit = (text: string) =>
      whatsapp
        .editMessage(account, line!.id, text)
        .catch((error) =>
          store.log(
            chatId,
            'whatsapp',
            `WhatsApp progress was not shown: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
    const timer = setInterval(() => {
      if (!line || secret(runId) || now() - line.sentAt > PROGRESS_EDIT_WINDOW_MS) return;
      const progress = deps.progress(chatId, store.run?.(chatId)?.id ?? runId);
      if (!progress || progress === shown) return;
      shown = progress;
      void edit(`${line.text}\n_${progress}_`);
    }, deps.progressMs);
    return {
      acknowledged: () => acknowledgement.stop(),
      async stop(): Promise<void> {
        clearInterval(timer);
        const acknowledged = await acknowledgement.stop();
        if (shown && acknowledged) await edit(acknowledged);
        shown = '';
      },
    };
  }

  const isWithdrawn = ({ account, ids }: Turn) =>
    ids.every((id) => whatsapp.store.isFinished(account, id));

  const anchorOf = ({ account, ids }: Turn) =>
    ids.findLast((id) => !NOTE_ID.test(id) && deps.quoteFor(account, id));

  const settle = (turns: readonly Turn[], emoji: string) => {
    const first = new Map(turns.map((turn) => [turn.ids[0]!, turn]));
    for (const [id, turn] of first) {
      if (isWithdrawn(turn)) continue;
      deps.finish(turn.account, turn.ids);
      deps.react(turn.account, id, emoji);
    }
  };

  function quoteOf(turn: Turn): WhatsAppQuote | null {
    const anchor = anchorOf(turn);
    if (!anchor) return null;
    const moved = whatsapp.store.messagesSince(turn.account, anchor) > 0;
    return moved || now() - turn.startedAt > QUOTE_AFTER_MS
      ? deps.quoteFor(turn.account, anchor)
      : null;
  }

  async function answer(
    flight: Flight,
    submission: WhatsAppSubmission,
    admitted: Admitted,
    rootRunId: string,
  ): Promise<void> {
    const first = flight.turns[0]!;
    const { account, bot, chatId } = first;
    const { runId } = admitted;
    const work = runId && runId === admitted.rootRunId ? showWork(first, runId) : null;
    try {
      await submission.wait(BACKGROUND_CONTEXT);
      const acknowledgement = (await work?.acknowledged()) ?? null;
      if (submission.dream || admitted.kind === 'dream') {
        flight.open = false;
        await whatsapp.sendToOwner(account, {
          message: `Memory update finished for ${bot.name}.`,
          botId: bot.id,
          botName: bot.name,
          chatId,
          includeLink: false,
          priority: 'reply',
        });
        settle(flight.turns, '✅');
        return;
      }
      const sliceIds = await deliverer.waitForRootSettle(
        account,
        chatId,
        rootRunId,
        first.preAskKeys,
      );
      flight.open = false;
      await work?.stop();
      if (!sliceIds) return;
      const last =
        flight.turns.findLast((turn) => !isWithdrawn(turn) && anchorOf(turn)) ??
        flight.turns.at(-1)!;
      const outcome = await deliverer.deliverRunReply({
        account,
        chatId,
        bot,
        rootRunId,
        primaryRunId: runId ?? submission.id,
        sliceIds,
        preAskKeys: first.preAskKeys,
        spoken: flight.turns.some((turn) => turn.spoken),
        quote: quoteOf(last),
        acknowledgement,
      });
      if (outcome === 'sent') settle(flight.turns, '✅');
    } catch (error) {
      await work?.stop();
      flight.open = false;
      await explain(flight.turns, error);
    }
  }

  async function explain(turns: readonly Turn[], error: unknown) {
    const { account, bot, chatId } = turns[0]!;
    const reason = error instanceof Error ? error.message : String(error);
    store.log(chatId, 'whatsapp', `Inbound WhatsApp turn failed: ${reason}`);
    if (turns.every(isWithdrawn)) return;
    const release = () => {
      for (const turn of turns) deps.release(account, turn.ids);
    };
    if (isRetryableSend(error)) {
      release();
      return;
    }
    if (isStopped(error)) {
      settle(turns, '⏹️');
      return;
    }
    const chatUrl = deps.botUrl(bot.id);
    try {
      await whatsapp.sendToOwner(account, {
        message: friendlyWhatsAppError(bot.name, error),
        botId: bot.id,
        botName: bot.name,
        chatId,
        chatUrl,
        includeLink: Boolean(chatUrl),
        runId: 'wa-note',
        priority: 'reply',
      });
      settle(turns, '❌');
    } catch (sendError) {
      release();
      store.log(
        chatId,
        'whatsapp',
        `WhatsApp error notice was not sent: ${sendError instanceof Error ? sendError.message : String(sendError)}`,
      );
    }
  }

  async function fly(turn: Turn, submission: WhatsAppSubmission, admitted: Admitted) {
    const rootRunId = admitted.rootRunId ?? admitted.runId ?? submission.id;
    whatsapp.store.bindTurnRun(turn.account, turn.requestId, rootRunId);
    for (let current = flights.get(rootRunId); current; current = flights.get(rootRunId)) {
      if (current.open) {
        current.turns.push(turn);
        void submission.wait(BACKGROUND_CONTEXT).catch(() => {});
        await current.done;
        return;
      }
      await current.done;
    }
    const flight: Flight = {
      open: true,
      turns: [turn],
      done: Promise.resolve(),
    };
    flights.set(rootRunId, flight);
    flight.done = answer(flight, submission, admitted, rootRunId).finally(() =>
      flights.delete(rootRunId),
    );
    await flight.done;
  }

  async function submitTurn(turn: Turn, content: string, attachmentIds: string[]) {
    const admitted: Admitted = {};
    const send = (requestId: string) =>
      deps.submit(turn.chatId, content, requestId, null, {
        source: 'owner',
        words: 'person',
        account: turn.account,
        ...(attachmentIds.length ? { attachmentIds } : {}),
        onAdmitted: (native) => {
          admitted.kind = native.kind;
          if (native.kind === 'run') {
            admitted.runId = native.runId;
            admitted.rootRunId = native.rootRunId;
          }
        },
      });
    let submission: WhatsAppSubmission;
    try {
      submission = await send(turn.requestId);
    } catch (error) {
      if (!isClosingRaceError(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 300));
      submission = await send(`${turn.requestId}-retry`);
    }
    return { submission, admitted };
  }

  async function sayProblems(turn: Turn, problems: readonly string[]) {
    if (!problems.length) return;
    await whatsapp.sendToOwner(turn.account, {
      message: [...new Set(problems)].join('\n'),
      botId: turn.bot.id,
      botName: turn.bot.name,
      chatId: turn.chatId,
      runId: 'wa-note',
      includeLink: false,
      priority: 'reply',
      quote: quoteOf(turn),
    });
  }

  async function start(
    account: string,
    bot: BotRecord,
    chatId: string,
    received: readonly WhatsAppItem[],
  ): Promise<void> {
    const items = received.filter((item) => !isDropped(item));
    const idOf = (item: WhatsAppItem) => item.event.waMessageId;
    const unreadable = items.filter((item) => item.problem);
    const readable = items.filter((item) => !item.problem);
    const preference = whatsapp.voiceRepliesOf(account);
    const spoken =
      preference === 'always' || (preference === 'auto' && readable.some((item) => item.spoken));
    const base = {
      account,
      bot,
      chatId,
      startedAt: now(),
      preAskKeys: new Set(approvals.listPending(account, chatId).map((ask) => ask.key)),
      spoken,
    };
    for (const id of items.map(idOf).filter((each) => !NOTE_ID.test(each))) {
      whatsapp.recordInboundRouting(account, originalId(id), bot.id, chatId);
      if (!whatsapp.store.hasMessage(account, id))
        whatsapp.store.recordMessage({
          account,
          botId: bot.id,
          chatId,
          waMessageId: id,
          direction: 'inbound',
          createdAt: now(),
        });
    }
    if (unreadable.length) {
      const failed: Turn = {
        ...base,
        requestId: '',
        ids: unreadable.map(idOf),
      };
      await sayProblems(
        failed,
        unreadable.map((item) => item.problem!),
      );
      for (const id of failed.ids) {
        deps.finish(account, [id]);
        deps.react(account, id, '❌');
      }
    }
    if (!readable.length) return;
    const ids = readable.map(idOf);
    const requestId = whatsAppRequestId(ids[0]!, spoken);
    const turn: Turn = { ...base, requestId, ids };
    await whatsapp.beginTyping(account).catch(() => {});
    const typing = setInterval(
      () => void whatsapp.setPresence(account, 'composing').catch(() => {}),
      deps.typingRefreshMs,
    );
    const working: Array<Promise<void>> = [];
    try {
      const files = readable.flatMap((item) => item.files);
      const attached = await attachWhatsAppFiles(deps.media, {
        account,
        chatId,
        botId: bot.id,
        files,
      });
      await sayProblems(turn, attached.problems);
      const onlyFiles = readable.every((item) => !item.event.text && !item.spoken);
      if (files.length && !attached.ids.length && onlyFiles) {
        settle([turn], '❌');
        return;
      }
      const kept = readable.filter((item) => !isDropped(item));
      if (!kept.length) return;
      whatsapp.store.follow(account, chatId, bot.id, latestJournalSeq(store.db, chatId), now());
      for (const item of kept)
        whatsapp.store.admitTurn(account, idOf(item), { botId: bot.id, chatId, requestId }, now());
      const parts = Math.max(1, Math.ceil(attached.ids.length / FILE_LIMITS.count));
      const more =
        parts > 1
          ? `[I sent ${attached.ids.length} files together. The first ${FILE_LIMITS.count} are here and the rest follow at once. Answer about all of them]\n`
          : '';
      for (let part = 0; part < parts; part++) {
        const from = part * FILE_LIMITS.count;
        const attachmentIds = attached.ids.slice(from, from + FILE_LIMITS.count);
        const piece = part ? { ...turn, requestId: `${requestId}-part${part + 1}` } : turn;
        const { submission, admitted } = await submitTurn(
          piece,
          part
            ? `[The rest of the files from my last WhatsApp message, part ${part + 1} of ${parts}]`
            : `${more}${kept.map(wordsOf).join('\n\n')}`,
          attachmentIds,
        );
        working.push(fly(piece, submission, admitted));
        if (kept.every(isDropped)) {
          if (admitted.runId === admitted.rootRunId) await deps.stopTree?.(chatId);
          break;
        }
      }
    } catch (error) {
      await explain([turn], error);
    } finally {
      void Promise.allSettled(working).then(async () => {
        clearInterval(typing);
        await whatsapp.endTyping(account).catch(() => {});
      });
    }
  }

  return {
    start,
    inFlight: (rootRunId: string) => flights.has(rootRunId),
  };
}
