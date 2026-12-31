import { toolMark } from '../../connectors/index.ts';
import type {
  SynthesizeWhatsAppVoiceNote,
  WhatsAppQuote,
  WhatsAppService,
} from '../../connectors/index.ts';
import { selectTurnReply } from '../../conversation/index.ts';
import type { PiEntry, ResultLinks } from '../../conversation/index.ts';
import type { RunRow, Store } from '../../store/index.ts';
import { extractReplyAfterRun } from '../../voice/index.ts';
import type { TranscriptEntryLike } from '../../voice/index.ts';
import type { WhatsAppApprovalBridge } from './whatsapp-approvals.ts';
import { extractTurnHtmlCards, renderWhatsAppHtmlCards } from './whatsapp-html-cards.ts';
import type { TurnHtmlCard } from './whatsapp-html-cards.ts';
import { isOffline } from './whatsapp-send-errors.ts';
import { prepareVoiceReply, speechFailure } from './whatsapp-voice-replies.ts';

const MAX_QUOTED_CONTEXT_CHARS = 500;
const LONG_REPLY_LINK_THRESHOLD = 2_000;
const MAX_AUTO_REPLY_CHARS = 12_000;

export function botOriginUrl(origin: string | null | undefined, botId: string): string | null {
  const trimmed = origin?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return `${parsed.origin}/b/${encodeURIComponent(botId)}`;
  } catch {
    return null;
  }
}

export function aliasesByBot(store: Pick<Store, 'db'>): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const rows = store.db.prepare('SELECT name, botId FROM bot_aliases').all() as Array<{
    name: string;
    botId: string;
  }>;
  for (const row of rows) {
    const list = map.get(row.botId) ?? [];
    list.push(row.name);
    map.set(row.botId, list);
  }
  return map;
}

export function withQuotedContext(text: string, quotedText?: string | null): string {
  const quoted = quotedText?.trim();
  if (!quoted) return text;
  const snippet =
    quoted.length > MAX_QUOTED_CONTEXT_CHARS
      ? `${quoted.slice(0, MAX_QUOTED_CONTEXT_CHARS - 3).trimEnd()}...`
      : quoted;
  return `[Replying to WhatsApp message: "${snippet}"]\n\n${text}`;
}

export function prepareAutoReply(
  reply: string,
  botName: string,
  chatUrl: string | null,
): { message: string; includeLink: boolean } {
  if (!reply) {
    return {
      message: chatUrl
        ? `${botName} made something that opens in Botroom: ${chatUrl}`
        : `${botName} made something that opens in Botroom.`,
      includeLink: false,
    };
  }
  if (reply.length > MAX_AUTO_REPLY_CHARS) {
    const limit = MAX_AUTO_REPLY_CHARS - 200;
    let cut = reply.lastIndexOf('\n\n', limit);
    if (cut < Math.floor(limit * 0.5)) cut = reply.lastIndexOf('\n', limit);
    if (cut < Math.floor(limit * 0.5)) cut = reply.lastIndexOf(' ', limit);
    if (cut < Math.floor(limit * 0.5)) cut = limit;
    const excerpt = reply.slice(0, cut).trimEnd();
    const suffix = chatUrl
      ? `\n\n...\n\nRead the full reply in Botroom: ${chatUrl}`
      : '\n\n...\n\nOpen Botroom to read the full reply.';
    return { message: `${excerpt}${suffix}`, includeLink: false };
  }
  return {
    message: reply,
    includeLink: Boolean(chatUrl) && reply.length > LONG_REPLY_LINK_THRESHOLD,
  };
}

function withoutAcknowledgement(reply: string, acknowledgement?: string | null): string {
  if (!acknowledgement) return reply;
  if (reply === acknowledgement) return '';
  return reply.startsWith(`${acknowledgement}\n`)
    ? reply.slice(acknowledgement.length).trim()
    : reply;
}

const SENT_THING =
  '(?:(?:the|your|a|an) )?(?:(?:map|contact|pdf|voice|audio|full|whatsapp) )?(?:pin|map|location|contact|card|file|files|pdf|document|photo|photos|picture|pictures|image|images|video|note|audio|recording|poll|link|reminder)';
const SENT_PLACE =
  '(?: (?:to you|above|here|on whatsapp|over whatsapp|via whatsapp|as a voice note))+';
const SENT_WHERE = SENT_PLACE.replace(/\+$/, '*');
const DELIVERY_NOTE = new RegExp(
  [
    `(?:(?:ok|okay|all),? )?(?:done|sent|shared)(?: it| them| that| ${SENT_THING})?${SENT_WHERE}`,
    `here(?:'s| is| are) ${SENT_THING}${SENT_WHERE}`,
    'here (?:you go|it is|they are)',
    `i(?:'ve| have)? (?:just |now )?(?:sent|shared|dropped|recorded)(?: it| them| that| you(?: it| them| that| ${SENT_THING}))${SENT_WHERE}`,
    `i(?:'ve| have)? (?:just |now )?(?:sent|shared|dropped|recorded) ${SENT_THING}${SENT_PLACE}`,
    `${SENT_THING} (?:is|are) (?:above|on its way|on the way)${SENT_WHERE}`,
    `${SENT_THING} (?:is|are|was|were|has been|have been) sent${SENT_PLACE}`,
  ]
    .map((form) => `(?:${form})`)
    .join('|')
    .replace(/^/, '^(?:')
    .replace(/$/, ')$'),
);

export function isDeliveryNote(reply: string): boolean {
  const text = reply
    .trim()
    .toLowerCase()
    .replaceAll('’', "'")
    .replace(/[.!]+$/, '');
  return !text || DELIVERY_NOTE.test(text);
}

export function isClosingRaceError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /closing|finishing|already ended|just finished/i.test(message);
}

export function hasPendingFollowThrough(db: Store['db'], rootRunId: string): boolean {
  try {
    const row = db
      .prepare(
        "SELECT 1 AS found FROM run_follow_through WHERE rootRunId=? AND status='pending' LIMIT 1",
      )
      .get(rootRunId) as { found: number } | undefined;
    return Boolean(row?.found);
  } catch {
    return false;
  }
}

export function extractReplyAcrossSlices(
  entries: TranscriptEntryLike[],
  sliceIds: ReadonlySet<string>,
  primaryRunId: string,
  removals?: ReturnType<ResultLinks['removals']>,
): string {
  let start = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]!;
    if (entry.kind === 'botroom.input' && typeof entry.data?.runId === 'string') {
      if (sliceIds.has(entry.data.runId)) {
        start = i;
      } else if (start !== -1) {
        break;
      }
    }
  }
  if (start >= 0) {
    let end = entries.length;
    for (let i = start + 1; i < entries.length; i++) {
      const entry = entries[i]!;
      if (
        entry.kind === 'botroom.input' &&
        typeof entry.data?.runId === 'string' &&
        !sliceIds.has(entry.data.runId)
      ) {
        end = i;
        break;
      }
    }
    const turn = entries.slice(start + 1, end);
    const hasIds = turn.every((entry) => typeof (entry as { id?: unknown }).id === 'string');
    if (hasIds) {
      const selected = selectTurnReply(
        turn as unknown as PiEntry[],
        (removals ?? new Map()) as Parameters<typeof selectTurnReply>[1],
      );
      if (selected?.text) return selected.text.trim();
    }
  }
  return extractReplyAfterRun(entries, primaryRunId).trim();
}

export function createWhatsAppReplyDeliverer(deps: {
  whatsapp: WhatsAppService;
  store: {
    latestRun?: (chatId: string) => RunRow | null | undefined;
    slicesOf?: (rootRunId: string) => RunRow[];
    readLabels?: (rootRunId: string) => { confidentiality?: string } | null;
    db: Store['db'];
    log: Store['log'];
  };
  transcript: (chatId: string) => Promise<{ entries: TranscriptEntryLike[] }>;
  resultLinks?: Pick<ResultLinks, 'removals'>;
  synthesizeVoiceNote?: SynthesizeWhatsAppVoiceNote | null;
  approvals: WhatsAppApprovalBridge;
  botUrl: (botId: string) => string | null;
  now: () => number;
  multiSlicePollMs: number;
  multiSliceMaxWaitMs: number;
}) {
  const {
    whatsapp,
    store,
    transcript,
    resultLinks,
    synthesizeVoiceNote,
    approvals,
    botUrl,
    now,
    multiSlicePollMs,
    multiSliceMaxWaitMs,
  } = deps;

  async function waitForRootSettle(
    account: string,
    chatId: string,
    rootRunId: string,
    preAskKeys: ReadonlySet<string>,
  ): Promise<string[] | null> {
    if (!store.slicesOf) return [rootRunId];
    const deadline = now() + multiSliceMaxWaitMs;
    while (now() < deadline) {
      const slices = store.slicesOf(rootRunId).filter((row) => row.chatId === chatId);
      const running = slices.some((row) => row.status === 'running');
      const queued = hasPendingFollowThrough(store.db, rootRunId);
      const newAsks = approvals
        .listPending(account, chatId)
        .filter((ask) => !preAskKeys.has(ask.key));
      if (!running && (!queued || newAsks.length)) {
        return slices.length ? slices.map((row) => row.id) : [rootRunId];
      }
      await new Promise((resolve) => setTimeout(resolve, multiSlicePollMs));
    }
    return null;
  }

  type AnswerTarget = {
    account: string;
    chatId: string;
    bot: { id: string; name: string };
    runId: string;
    quote?: WhatsAppQuote | null;
  };

  async function sendVoiceReply({
    account,
    chatId,
    bot,
    runId,
    quote,
    reply,
  }: AnswerTarget & { reply: string }): Promise<boolean> {
    const voiceReply = synthesizeVoiceNote ? prepareVoiceReply(reply) : null;
    if (!synthesizeVoiceNote || !voiceReply) return false;
    const last = whatsapp.store.latestOutboundBot(account);
    const introduced = Boolean(last && last.botId !== bot.id);
    let audio;
    try {
      audio = await synthesizeVoiceNote({
        account,
        text: introduced ? `${bot.name} here. ${voiceReply.spoken}` : voiceReply.spoken,
        botId: bot.id,
        chatId,
      });
    } catch (error) {
      store.log(
        chatId,
        'whatsapp',
        `WhatsApp voice reply fell back to text: ${speechFailure(error)}`,
      );
      return false;
    }
    try {
      await whatsapp.sendMediaToOwner(account, {
        ...audio,
        caption: voiceReply.links,
        introduced,
        includeLink: false,
        botId: bot.id,
        botName: bot.name,
        chatId,
        runId,
        quote,
        priority: 'reply',
      });
      return true;
    } catch (error) {
      if (isOffline(error)) throw error;
      store.log(
        chatId,
        'whatsapp',
        `WhatsApp voice reply fell back to text: ${speechFailure(error)}`,
      );
      return false;
    }
  }

  async function sendSecretNotice({ account, chatId, bot, runId, quote }: AnswerTarget) {
    const chatUrl = botUrl(bot.id);
    store.log(
      chatId,
      'whatsapp',
      'Blocked WhatsApp auto-reply because the run accessed secret data.',
    );
    await whatsapp.sendToOwner(account, {
      message: chatUrl
        ? `I have an answer for you, but it involves secret information, so I cannot send it over WhatsApp. View it in Botroom: ${chatUrl}`
        : 'I have an answer for you, but it involves secret information, so I cannot send it over WhatsApp. Open Botroom to view it.',
      botId: bot.id,
      botName: bot.name,
      chatId,
      runId,
      quote,
      priority: 'reply',
      includeLink: false,
    });
  }

  async function sendAnswer(
    target: AnswerTarget & {
      reply: string;
      cards?: readonly TurnHtmlCard[];
      spoken?: boolean;
    },
  ): Promise<void> {
    const { account, chatId, bot, runId, quote, reply, cards = [], spoken = false } = target;
    const chatUrl = botUrl(bot.id);
    if (spoken && !cards.length && (await sendVoiceReply({ ...target, reply }))) return;
    const prepared = prepareAutoReply(reply, bot.name, chatUrl);
    const { images, hasUnrenderedCards } = renderWhatsAppHtmlCards(cards);
    const includeLink = prepared.includeLink || (Boolean(chatUrl) && hasUnrenderedCards);
    let sentImages = 0;
    if (images.length) {
      const firstCaption =
        includeLink && chatUrl && !prepared.message.includes(chatUrl)
          ? `${prepared.message}\n\nOpen in Botroom: ${chatUrl}`
          : prepared.message;
      try {
        for (const [index, image] of images.entries()) {
          const mark = index === images.length - 1 ? runId : `${runId}#image-${index}`;
          if (runId && mark !== runId && whatsapp.hasOutboundForRun(account, mark)) continue;
          await whatsapp.sendMediaToOwner(account, {
            bytes: image.png,
            fileName: image.fileName,
            caption: index === 0 ? firstCaption : image.title,
            botId: bot.id,
            botName: bot.name,
            chatId,
            runId: mark,
            quote: index === 0 ? quote : null,
            priority: 'reply',
          });
          sentImages += 1;
        }
        return;
      } catch (error) {
        store.log(
          chatId,
          'whatsapp',
          `WhatsApp visual card image delivery fell back to text: ${error instanceof Error ? error.message : String(error)}`,
        );
        if (sentImages || isOffline(error)) throw error;
      }
    }
    await whatsapp.sendToOwner(account, {
      message: prepared.message,
      botId: bot.id,
      botName: bot.name,
      chatId,
      chatUrl,
      includeLink: includeLink || (Boolean(chatUrl) && cards.length > 0),
      runId,
      quote,
      priority: 'reply',
    });
  }

  const isSecret = (runId: string) => store.readLabels?.(runId)?.confidentiality === 'secret';

  function covered(account: string, runIds: readonly string[], reply: string): boolean {
    return runIds.some((id) => {
      const marks = whatsapp.store.toolMarksOf(account, id);
      return marks.length > 0 && (isDeliveryNote(reply) || marks.includes(toolMark(id, reply)));
    });
  }

  async function deliverRunReply(input: {
    account: string;
    chatId: string;
    bot: { id: string; name: string };
    rootRunId: string;
    primaryRunId: string;
    sliceIds: string[];
    preAskKeys: ReadonlySet<string>;
    spoken?: boolean;
    quote?: WhatsAppQuote | null;
    acknowledgement?: string | null;
  }): Promise<'sent' | 'asked' | 'nothing'> {
    const { account, chatId, bot, rootRunId, primaryRunId, sliceIds, preAskKeys } = input;
    const runId = sliceIds.at(-1) ?? primaryRunId;
    const target = { account, chatId, bot, runId, quote: input.quote };
    const raised = approvals.listPending(account, chatId).some((ask) => !preAskKeys.has(ask.key));
    const secret = isSecret(rootRunId);
    if (secret && !raised) {
      await sendSecretNotice(target);
      return 'sent';
    }
    const answered = !secret && (await answerOnce(input, target));
    const surfaced = await approvals.surfaceNewAsks(account, chatId, preAskKeys);
    if (answered) return 'sent';
    return raised || surfaced.length ? 'asked' : 'nothing';
  }

  async function answerOnce(
    input: Parameters<typeof deliverRunReply>[0],
    target: AnswerTarget,
  ): Promise<boolean> {
    const { account, chatId, rootRunId, primaryRunId, sliceIds } = input;
    const { runId } = target;
    const runIds = [...new Set([rootRunId, primaryRunId, ...sliceIds])];
    if (runIds.some((id) => whatsapp.hasOutboundForRun(account, id))) return true;
    const after = await transcript(chatId);
    const sliceSet = new Set(runIds);
    const reply = withoutAcknowledgement(
      extractReplyAcrossSlices(after.entries, sliceSet, runId, resultLinks?.removals(chatId)),
      input.acknowledgement,
    );
    const cards = extractTurnHtmlCards(after.entries, sliceSet);
    if (!cards.length && covered(account, runIds, reply)) return true;
    if (!reply && !cards.length) return false;
    await sendAnswer({ ...target, reply, cards, spoken: input.spoken });
    return true;
  }

  function wholeReply(entries: TranscriptEntryLike[], runId: string, chatId: string, cut: string) {
    const full = extractReplyAcrossSlices(
      entries,
      new Set([runId]),
      runId,
      resultLinks?.removals(chatId),
    );
    const start = cut.replace(/…$/, '').trimEnd();
    if (full.length > start.length && full.startsWith(start.slice(0, 200))) return full;
    const chat = 'Open Botroom to read the rest.';
    return `${start}…\n\n${chat}`;
  }

  async function deliverRecorded(
    target: AnswerTarget & {
      sourceRunId: string | null;
      recordedAt: number;
      rootRunId: string;
      reply: string;
      truncated: boolean;
      spoken: boolean;
    },
  ): Promise<void> {
    const { account, chatId, sourceRunId, rootRunId, truncated } = target;
    if (sourceRunId && (isSecret(rootRunId) || isSecret(sourceRunId))) {
      const runId = `${rootRunId}#secret`;
      if (whatsapp.store.lastOutboundForRun(account, runId) <= target.recordedAt)
        await sendSecretNotice({ ...target, runId });
      return;
    }
    if (sourceRunId && covered(account, [sourceRunId], target.reply)) return;
    const { entries } = sourceRunId ? await transcript(chatId) : { entries: [] };
    const reply = truncated
      ? wholeReply(entries, sourceRunId ?? '', chatId, target.reply)
      : target.reply;
    const cards = extractTurnHtmlCards(entries, new Set([sourceRunId ?? '']));
    await sendAnswer({ ...target, reply, cards });
  }

  return { waitForRootSettle, deliverRunReply, deliverRecorded, covered };
}
