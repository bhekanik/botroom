import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import type { Privacy } from '../../access/index.ts';
import { resolveBotAddressing } from '../../connectors/index.ts';
import type { WhatsAppOwnerInboundEvent, WhatsAppService } from '../../connectors/index.ts';
import type { NativeAdmission } from '../../conversation/index.ts';
import type { Store } from '../../store/index.ts';
import { extractReplyAfterRun } from '../../voice/index.ts';
import type { TranscriptEntryLike } from '../../voice/index.ts';

type BotRecord = { id: string; name: string };
type Submission = { id: string; wait: (ctx: typeof BACKGROUND_CONTEXT) => Promise<unknown> };

export type WhatsAppInboundDeps = {
  whatsapp: WhatsAppService;
  store: {
    bots(): ReadonlyArray<BotRecord>;
    db: Store['db'];
    log: Store['log'];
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
      onAdmitted: (native: NativeAdmission) => void;
    },
  ) => Promise<Submission>;
  transcript: (chatId: string) => Promise<{ entries: TranscriptEntryLike[] }>;
  publicOrigin: () => string | null;
  personName?: (account: string, chatId: string) => string | null;
  now?: () => number;
  ackAfterMs?: number;
  typingRefreshMs?: number;
};

const ACK_AFTER_MS = 5_000;
const TYPING_REFRESH_MS = 10_000;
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

function botOriginUrl(origin: string | null | undefined, botId: string): string | null {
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

function aliasesByBot(store: Pick<Store, 'db'>): Map<string, string[]> {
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

export function routeWhatsAppBot(
  deps: Pick<WhatsAppInboundDeps, 'whatsapp' | 'store' | 'privacy'>,
  event: WhatsAppOwnerInboundEvent,
): { bot: BotRecord; text: string } | null {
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
    return { bot: byId.get(addressed.botId)!, text: addressed.text };
  }

  if (event.quotedMessageId) {
    const quoted = deps.whatsapp.findMessage(event.account, event.quotedMessageId);
    if (quoted?.botId && byId.has(quoted.botId)) {
      return { bot: byId.get(quoted.botId)!, text: event.text };
    }
  }

  const defaultBotId = deps.whatsapp.defaultBotIdOf(event.account);
  if (defaultBotId && byId.has(defaultBotId)) {
    return { bot: byId.get(defaultBotId)!, text: event.text };
  }

  const latestBotId = deps.whatsapp.latestBotId(event.account);
  if (latestBotId && byId.has(latestBotId)) {
    return { bot: byId.get(latestBotId)!, text: event.text };
  }

  const owned = visible.find((bot) => deps.privacy.ownsBot(event.account, bot.id));
  return { bot: owned ?? visible[0]!, text: event.text };
}

export function wireWhatsAppInbound(deps: WhatsAppInboundDeps): void {
  const {
    whatsapp,
    store,
    desks,
    submit,
    transcript,
    publicOrigin,
    personName,
    now = Date.now,
    ackAfterMs = ACK_AFTER_MS,
    typingRefreshMs = TYPING_REFRESH_MS,
  } = deps;
  whatsapp.setInboundHandler(async (event) => {
    const routed = routeWhatsAppBot(deps, event);
    if (!routed) {
      await whatsapp.sendToOwner(event.account, {
        message: 'No bot is available for your account yet. Create a bot in Botroom first.',
      });
      return;
    }

    const { bot, text } = routed;
    const chat = await desks.ensure(bot.id, event.account);
    const chatUrl = botOriginUrl(publicOrigin(), bot.id);
    const startedAt = now();
    const typing = () => whatsapp.setPresence(event.account, 'composing').catch(() => {});
    await typing();
    const typingTimer = setInterval(() => void typing(), typingRefreshMs);
    let ack: Promise<unknown> | null = null;
    const ackTimer = setTimeout(() => {
      let resolvedName: string | null = null;
      try {
        resolvedName = personName?.(event.account, chat.id) ?? null;
      } catch {}
      ack = whatsapp
        .sendToOwner(event.account, {
          message: whatsAppAckText(event.waMessageId, resolvedName),
          botId: bot.id,
          botName: bot.name,
        })
        .then(typing)
        .catch(() => {});
    }, ackAfterMs);
    const settleAck = async () => {
      clearTimeout(ackTimer);
      clearInterval(typingTimer);
      await ack;
    };
    const admitted: { runId?: string } = {};
    try {
      const accepted = await submit(chat.id, text, `wa-${event.waMessageId}`, null, {
        source: 'owner',
        words: 'person',
        account: event.account,
        onAdmitted: (native) => {
          if (native.kind === 'run') admitted.runId = native.runId;
        },
      });
      await accepted.wait(BACKGROUND_CONTEXT);
      await settleAck();
      if (whatsapp.hasOutboundSince(event.account, chat.id, startedAt)) return;
      const after = await transcript(chat.id);
      const reply = extractReplyAfterRun(after.entries, admitted.runId ?? accepted.id).trim();
      const body =
        reply ||
        (chatUrl
          ? `Open ${bot.name} in Botroom to review or continue: ${chatUrl}`
          : 'Done. Open Botroom to review.');
      await whatsapp.sendToOwner(event.account, {
        message: body,
        botId: bot.id,
        botName: bot.name,
        chatId: chat.id,
        chatUrl,
      });
    } catch (error) {
      await settleAck();
      const reason = error instanceof Error ? error.message : String(error);
      store.log(chat.id, 'whatsapp', `Inbound WhatsApp turn failed: ${reason}`);
      await whatsapp
        .sendToOwner(event.account, {
          message: `Could not deliver your message to ${bot.name}: ${reason}`,
          botId: bot.id,
          botName: bot.name,
          chatId: chat.id,
          chatUrl,
        })
        .catch(() => {});
    } finally {
      await whatsapp.setPresence(event.account, 'paused').catch(() => {});
    }
  });
}
