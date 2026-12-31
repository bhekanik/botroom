import type { Privacy } from '../../access/index.ts';
import { resolveBotAddressing } from '../../connectors/index.ts';
import type { WhatsAppOwnerInboundEvent, WhatsAppService } from '../../connectors/index.ts';
import type { Store } from '../../store/index.ts';
import { VOICE_TRANSCRIPT_MARK } from './whatsapp-media.ts';
import type { WhatsAppItem } from './whatsapp-media.ts';
import { aliasesByBot } from './whatsapp-replies.ts';
import { NOTE_ID } from './whatsapp-stored.ts';

export type BotRecord = { id: string; name: string };

type RoutingDeps = {
  whatsapp: Pick<WhatsAppService, 'findMessage' | 'defaultBotIdOf' | 'latestBotId' | 'store'>;
  store: { bots(): ReadonlyArray<BotRecord>; db: Store['db'] };
  privacy: Pick<Privacy, 'canSeeBot' | 'ownsBot'>;
};
type Route = { bot: BotRecord; text: string; explicit: boolean };

export function visibleBots(
  deps: Pick<RoutingDeps, 'store' | 'privacy'>,
  account: string,
): BotRecord[] {
  return deps.store
    .bots()
    .filter((bot) => deps.privacy.canSeeBot(account, bot.id))
    .map((bot) => ({ id: bot.id, name: bot.name }));
}

const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function spokenBot(
  words: string,
  candidates: ReadonlyArray<{ id: string; names: readonly string[] }>,
): string | null {
  const names = candidates
    .flatMap(({ id, names: all }) => all.map((name) => ({ id, name: name.trim() })))
    .filter(({ name }) => name)
    .sort((a, b) => b.name.length - a.name.length);
  for (const { id, name } of names) {
    const greeted = new RegExp(`^(?:hey|hi|hello|ok|okay)[,\\s]+${escaped(name)}\\b`, 'iu');
    const called = new RegExp(`^${escaped(name)}\\s*[,.:!?-]`, 'iu');
    if (greeted.test(words) || called.test(words)) return id;
  }
  return null;
}

function directRoute(
  deps: RoutingDeps,
  visible: readonly BotRecord[],
  event: Pick<WhatsAppOwnerInboundEvent, 'account' | 'quotedMessageId'>,
  text: string,
): Route | null {
  const byId = new Map(visible.map((bot) => [bot.id, bot]));
  const aliases = aliasesByBot(deps.store);
  const candidates = visible.map((bot) => ({
    id: bot.id,
    names: [bot.name, ...(aliases.get(bot.id) ?? [])],
  }));
  const addressed = resolveBotAddressing(text, candidates);
  if (addressed)
    return {
      bot: byId.get(addressed.botId)!,
      text: addressed.text,
      explicit: true,
    };
  const [, words] = text.split(VOICE_TRANSCRIPT_MARK);
  const called = words ? spokenBot(words.trim(), candidates) : null;
  if (called) return { bot: byId.get(called)!, text, explicit: true };
  const quoted = event.quotedMessageId
    ? deps.whatsapp.findMessage(event.account, event.quotedMessageId)
    : null;
  const bot = quoted?.botId ? byId.get(quoted.botId) : undefined;
  return bot ? { bot, text, explicit: false } : null;
}

function placedRoute(
  deps: RoutingDeps,
  visible: readonly BotRecord[],
  event: WhatsAppOwnerInboundEvent,
  text: string,
): Route | null {
  const bot = visible.find(({ id }) => id === event.forBot);
  return bot ? { bot, text, explicit: true } : directRoute(deps, visible, event, text);
}

const savedBotOf = (deps: RoutingDeps, { account, waMessageId }: WhatsAppOwnerInboundEvent) =>
  deps.whatsapp.store.turn(account, waMessageId)?.botId ?? null;

function usualBot(
  deps: RoutingDeps,
  visible: readonly BotRecord[],
  account: string,
  saved: string | null,
  companion?: string | null,
): BotRecord | null {
  const find = (id: string | null) => visible.find((bot) => bot.id === id);
  return (
    find(saved) ??
    find(deps.whatsapp.defaultBotIdOf(account)) ??
    find(companion ?? null) ??
    find(deps.whatsapp.latestBotId(account)) ??
    visible.find((bot) => deps.privacy.ownsBot(account, bot.id)) ??
    visible[0] ??
    null
  );
}

export function routeWhatsAppBot(
  deps: RoutingDeps,
  event: WhatsAppOwnerInboundEvent,
  companion?: string | null,
): Route | null {
  const visible = visibleBots(deps, event.account);
  const direct = placedRoute(deps, visible, event, event.text);
  if (direct) return direct;
  const bot = usualBot(deps, visible, event.account, savedBotOf(deps, event), companion);
  return bot ? { bot, text: event.text, explicit: false } : null;
}

export function addressedBot(
  deps: RoutingDeps,
  account: string,
  text: string,
): { botId: string; name: string; text: string } | null {
  const visible = visibleBots(deps, account);
  const route = directRoute(deps, visible, { account, quotedMessageId: null }, text);
  return route && { botId: route.bot.id, name: route.bot.name, text: route.text };
}

export type Place = { follows: Place | null; carried: string | null; botId: string | null };

export function groupByBot(
  deps: RoutingDeps,
  account: string,
  placed: ReadonlyArray<{ item: WhatsAppItem; place: Place }>,
): Array<{ bot: BotRecord; items: WhatsAppItem[] }> {
  const visible = visibleBots(deps, account);
  const direct = placed.map(({ item }) => placedRoute(deps, visible, item.event, item.text));
  const named = direct.map((route, index) =>
    NOTE_ID.test(placed[index]!.item.event.waMessageId) ? null : route,
  );
  const groups: Array<{ bot: BotRecord; items: WhatsAppItem[] }> = [];
  for (const [index, { item, place }] of placed.entries()) {
    const captionless = Boolean(item.event.media) && !item.event.text && !item.spoken;
    place.carried = direct[index]?.bot.id ?? place.follows?.carried ?? null;
    const together = deps.whatsapp.defaultBotIdOf(account) ? null : place.follows?.botId;
    const bot =
      visible.find(({ id }) => id === place.carried) ??
      (captionless ? named.slice(index + 1).find(Boolean)?.bot : undefined) ??
      visible.find(({ id }) => id === together) ??
      usualBot(deps, visible, account, savedBotOf(deps, item.event));
    if (!bot) return [];
    place.botId = bot.id;
    place.follows = null;
    const routed = { ...item, text: direct[index]?.text ?? item.text };
    const last = groups.at(-1);
    if (last?.bot.id === bot.id) last.items.push(routed);
    else groups.push({ bot, items: [routed] });
  }
  return groups;
}
