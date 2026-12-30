import type { SynthesizeWhatsAppVoiceNote, WhatsAppService } from '../../connectors/index.ts';
import { selectTurnReply } from '../../conversation/index.ts';
import type { PiEntry, ResultLinks } from '../../conversation/index.ts';
import type { RunRow, Store } from '../../store/index.ts';
import { extractReplyAfterRun } from '../../voice/index.ts';
import type { TranscriptEntryLike } from '../../voice/index.ts';
import type { WhatsAppApprovalBridge } from './whatsapp-approvals.ts';
import { extractTurnHtmlCards, renderWhatsAppHtmlCards } from './whatsapp-html-cards.ts';
import { isVoiceNoteRequest, prepareVoiceReply } from './whatsapp-voice-replies.ts';

const MAX_QUOTED_CONTEXT_CHARS = 500;
const LONG_REPLY_LINK_THRESHOLD = 2_000;
const MAX_AUTO_REPLY_CHARS = 12_000;

export const WHATSAPP_ACK_TEXTS = [
  'Got it. I’m working on it and will reply here.',
  'On it. I’ll send the answer here when it’s ready.',
  'Looking into this now. I’ll reply here shortly.',
  'Got your message. Give me a moment to work it out.',
  'Working on it. You’ll get the answer here.',
] as const;

const WHATSAPP_NAMED_ACK_TEMPLATES = [
  (name: string) => `Got it, ${name}. I’m working on it and will reply here.`,
  (name: string) => `On it, ${name}. I’ll send the answer here when it’s ready.`,
  (name: string) => `Looking into this now, ${name}. I’ll reply here shortly.`,
  (name: string) => `Got your message, ${name}. Give me a moment to work it out.`,
  (name: string) => `Working on it, ${name}. You’ll get the answer here.`,
] as const;

export function whatsAppAckText(waMessageId: string, personName?: string | null): string {
  let hash = 0;
  for (const char of waMessageId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const cleanName = personName?.trim();
  if (cleanName) {
    return WHATSAPP_NAMED_ACK_TEMPLATES[hash % WHATSAPP_NAMED_ACK_TEMPLATES.length]!(cleanName);
  }
  return WHATSAPP_ACK_TEXTS[hash % WHATSAPP_ACK_TEXTS.length]!;
}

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
        ? `Open ${botName} in Botroom to review or continue: ${chatUrl}`
        : 'Done. Open Botroom to review.',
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

export function isClosingRaceError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /closing|finishing|already ended|just finished/i.test(message);
}

export function friendlyWhatsAppError(botName: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/cancelled by stop/i.test(message)) return `Stopped working on that message for ${botName}.`;
  if (/secret/i.test(message) && /message|vault/i.test(message)) {
    return 'That message looks like it contains a saved secret, so Botroom blocked it for safety. Send it in Botroom instead.';
  }
  if (/budget|cap reached|spending limit/i.test(message)) {
    return `${botName} paused because your usage budget was reached. Adjust limits in Botroom Settings.`;
  }
  if (/model|provider|api key|not configured|unavailable/i.test(message)) {
    return `${botName} could not reach its model right now (${message}). Check Settings → Models in Botroom.`;
  }
  return `Could not deliver your message to ${botName}: ${message}`;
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
  continuationWaitMs: number;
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
    continuationWaitMs,
  } = deps;

  async function waitForRootSettle(
    account: string,
    chatId: string,
    rootRunId: string,
    preAskKeys: ReadonlySet<string>,
  ): Promise<string[]> {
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
    const finalSlices = store.slicesOf(rootRunId).filter((row) => row.chatId === chatId);
    return finalSlices.length ? finalSlices.map((row) => row.id) : [rootRunId];
  }

  async function sendVoiceReply(input: {
    account: string;
    chatId: string;
    bot: { id: string; name: string };
    runId: string;
    reply: string;
  }): Promise<boolean> {
    const { account, chatId, bot, runId, reply } = input;
    const voiceReply = synthesizeVoiceNote ? prepareVoiceReply(reply) : null;
    if (!synthesizeVoiceNote || !voiceReply) return false;
    try {
      const audio = await synthesizeVoiceNote({
        account,
        text: voiceReply.spoken,
        botId: bot.id,
        chatId,
      });
      await whatsapp.sendMediaToOwner(account, {
        ...audio,
        caption: voiceReply.links,
        includeLink: false,
        botId: bot.id,
        botName: bot.name,
        chatId,
        runId,
        priority: 'reply',
      });
      return true;
    } catch (error) {
      store.log(
        chatId,
        'whatsapp',
        `WhatsApp voice reply fell back to text: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  async function deliverRunReply(input: {
    account: string;
    chatId: string;
    bot: { id: string; name: string };
    rootRunId: string;
    primaryRunId: string;
    sliceIds: string[];
    startedAt: number;
    preAskKeys: ReadonlySet<string>;
    voiceNote?: boolean;
  }): Promise<void> {
    const { account, chatId, bot, rootRunId, primaryRunId, sliceIds, startedAt, preAskKeys } =
      input;
    const chatUrl = botUrl(bot.id);
    if (rootRunId && store.readLabels?.(rootRunId)?.confidentiality === 'secret') {
      store.log(
        chatId,
        'whatsapp',
        'Blocked WhatsApp auto-reply because the run accessed secret data.',
      );
      await whatsapp.sendToOwner(account, {
        message: chatUrl
          ? `I finished your request, but the answer involves secret information so I cannot send it over WhatsApp. View it in Botroom: ${chatUrl}`
          : 'I finished your request, but the answer involves secret information so I cannot send it over WhatsApp. Open Botroom to view it.',
        botId: bot.id,
        botName: bot.name,
        chatId,
        runId: primaryRunId,
        priority: 'reply',
        includeLink: false,
      });
      return;
    }

    const surfacedAsks = await approvals.surfaceNewAsks(account, chatId, preAskKeys);
    const alreadySent =
      sliceIds.some((id) => whatsapp.hasOutboundForRun(account, chatId, id, startedAt)) ||
      whatsapp.hasOutboundForRun(account, chatId, rootRunId, startedAt);
    if (alreadySent) return;

    const after = await transcript(chatId);
    const sliceSet = new Set([rootRunId, primaryRunId, ...sliceIds]);
    const reply = extractReplyAcrossSlices(
      after.entries,
      sliceSet,
      sliceIds.at(-1) ?? primaryRunId,
      resultLinks?.removals(chatId),
    );
    const cards = extractTurnHtmlCards(after.entries, sliceSet);
    if (!reply && !cards.length && surfacedAsks.length) return;
    const prepared = prepareAutoReply(reply, bot.name, chatUrl);
    const runId = sliceIds.at(-1) ?? primaryRunId;
    if (
      input.voiceNote &&
      !cards.length &&
      (await sendVoiceReply({ account, chatId, bot, runId, reply }))
    ) {
      return;
    }
    const { images, hasUnrenderedCards } = renderWhatsAppHtmlCards(cards);
    const includeLink = prepared.includeLink || (Boolean(chatUrl) && hasUnrenderedCards);
    if (images.length) {
      try {
        const firstCaption =
          includeLink && chatUrl && !prepared.message.includes(chatUrl)
            ? `${prepared.message}\n\nOpen in Botroom: ${chatUrl}`
            : prepared.message;
        for (let i = 0; i < images.length; i++) {
          const image = images[i]!;
          await whatsapp.sendMediaToOwner(account, {
            bytes: image.png,
            fileName: image.fileName,
            caption: i === 0 ? firstCaption : image.title,
            botId: bot.id,
            botName: bot.name,
            chatId,
            runId,
            priority: 'reply',
          });
        }
        return;
      } catch (error) {
        store.log(
          chatId,
          'whatsapp',
          `WhatsApp visual card image delivery fell back to text: ${error instanceof Error ? error.message : String(error)}`,
        );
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
      priority: 'reply',
    });
  }

  function rootRequestId(run: RunRow): string | undefined {
    if (run.id === run.rootRunId) return run.requestId;
    return store.slicesOf?.(run.rootRunId).find((row) => row.id === run.rootRunId)?.requestId;
  }

  function watchContinuation(input: {
    account: string;
    chatId: string;
    botId: string;
    botName: string;
    priorRunId: string | null;
  }): void {
    if (!store.latestRun) return;
    const { account, chatId, botId, botName, priorRunId } = input;
    const startedAt = now();
    const preAskKeys = new Set(approvals.listPending(account, chatId).map((ask) => ask.key));
    void (async () => {
      const deadline = now() + continuationWaitMs;
      let targetRun: RunRow | null = null;
      while (now() < deadline) {
        const latest = store.latestRun?.(chatId) ?? null;
        if (latest && latest.id !== priorRunId) {
          targetRun = latest;
          if (latest.status !== 'running' && !hasPendingFollowThrough(store.db, latest.rootRunId)) {
            break;
          }
        }
        await new Promise((resolve) => setTimeout(resolve, multiSlicePollMs));
      }
      if (!targetRun || targetRun.status === 'running') return;
      const sliceIds = store.slicesOf
        ? store
            .slicesOf(targetRun.rootRunId)
            .filter((row) => row.chatId === chatId)
            .map((row) => row.id)
        : [targetRun.id];
      await deliverRunReply({
        account,
        chatId,
        bot: { id: botId, name: botName },
        rootRunId: targetRun.rootRunId,
        primaryRunId: targetRun.id,
        sliceIds: sliceIds.length ? sliceIds : [targetRun.id],
        startedAt,
        preAskKeys,
        voiceNote: isVoiceNoteRequest(rootRequestId(targetRun)),
      });
    })().catch((error) => {
      store.log(
        chatId,
        'whatsapp',
        `WhatsApp continuation delivery failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }

  return { waitForRootSettle, deliverRunReply, watchContinuation };
}
