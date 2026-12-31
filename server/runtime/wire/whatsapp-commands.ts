import type { Privacy } from '../../access/index.ts';
import type {
  WhatsAppOwnerInboundEvent,
  WhatsAppService,
  WhatsAppVoiceReplies,
} from '../../connectors/index.ts';
import type { WhatsAppApprovalBridge } from './whatsapp-approvals.ts';

import { aliasesByBot } from './whatsapp-replies.ts';
import { visibleBots } from './whatsapp-routing.ts';
import type { BotRecord } from './whatsapp-routing.ts';

export type WhatsAppCommandDeps = {
  whatsapp: WhatsAppService;
  store: {
    bots(): ReadonlyArray<BotRecord>;
  };
  privacy: Pick<Privacy, 'canSeeBot' | 'ownsBot'>;
  canStop: boolean;
  waitingOn: (account: string, botId: string) => boolean;
  stopBot: (account: string, botId: string) => Promise<boolean>;
  approvals: WhatsAppApprovalBridge;
  aliasesByBot: () => Map<string, string[]>;
};

function levenshtein(a: string, b: string): number {
  const s = a.toLowerCase();
  const t = b.toLowerCase();
  if (s === t) return 0;
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  let prev = Array.from({ length: t.length + 1 }, (_, i) => i);
  for (let i = 1; i <= s.length; i++) {
    const curr = [i];
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + cost);
    }
    prev = curr;
  }
  return prev[t.length]!;
}

export function suggestBotName(
  mention: string,
  bots: ReadonlyArray<BotRecord>,
  aliases: ReadonlyMap<string, string[]>,
): string | null {
  const probe = mention.trim().toLowerCase();
  if (!probe) return null;
  let best: { name: string; distance: number } | null = null;
  for (const bot of bots) {
    const candidates = [bot.name, ...(aliases.get(bot.id) ?? [])];
    for (const candidate of candidates) {
      const lower = candidate.toLowerCase();
      if (lower.startsWith(probe) || probe.startsWith(lower)) {
        return bot.name;
      }
      const distance = levenshtein(probe, lower);
      const maxDistance = probe.length <= 4 ? 1 : 2;
      if (distance <= maxDistance && (!best || distance < best.distance)) {
        best = { name: bot.name, distance };
      }
    }
  }
  return best?.name ?? null;
}

export function extractUnknownMention(text: string): string | null {
  const match = /^@([a-zA-Z0-9_-]{2,32})(?:\s|$|[,.:;!?])/.exec(text.trim());
  return match ? match[1]! : null;
}

export function misspelledBot(
  deps: Parameters<typeof visibleBots>[0],
  { account, text }: { account: string; text: string },
): string | null {
  const mention = extractUnknownMention(text);
  const suggestion =
    mention && suggestBotName(mention, visibleBots(deps, account), aliasesByBot(deps.store));
  return suggestion
    ? `I couldn’t find a bot named @${mention}. Did you mean *@${suggestion}*? Send */bots* to see all bots.`
    : null;
}

const COMMANDS = ['help', 'bots', 'default', 'voice', 'updates', 'pending', 'stop', 'status'];
const VOICE_MODES: Readonly<Record<WhatsAppVoiceReplies, string>> = {
  auto: 'You get a voice note back when you send one, and text otherwise.',
  always: 'Every answer that works out loud comes as a voice note.',
  never: 'Every answer comes as text.',
};
const isVoiceMode = (value: string): value is WhatsAppVoiceReplies =>
  Object.hasOwn(VOICE_MODES, value);

export const WHATSAPP_HELP = [
  '*Talk to your bots*',
  '- `@BotName message` picks a bot. You can also say its name first in a voice note',
  '- Swipe-reply to a message to answer that bot about that message',
  '- Send text, voice notes, photos, videos, stickers, files, contacts or a location',
  '- Send several messages in a row and they are read together',
  '- Edit a message to correct it, or delete it to stop the work',
  '',
  '*Approvals and questions*',
  '- React 👍 or 👎, or reply *approve* or *deny*',
  '- Tap a poll option, or reply in your own words',
  '',
  '*Commands*',
  '- */bots* lists your bots',
  '- */default <bot>* sets who gets plain messages (*/default auto* means the last one)',
  '- */voice auto*, *always* or *never* sets when you get voice notes',
  '- */updates on* or *off* sets whether later results and reminders arrive here',
  '- */pending* shows what is waiting for you',
  '- */stop* stops the current work',
  '- */status* shows the connection and active work',
].join('\n');

function nearestCommand(cmd: string): string | null {
  const [best] = COMMANDS.map((name) => ({
    name,
    distance: levenshtein(cmd, name),
  })).sort((a, b) => a.distance - b.distance);
  if (cmd.length >= 3) {
    const started = COMMANDS.find((name) => name.startsWith(cmd));
    if (started) return started;
  }
  return best && best.distance <= (cmd.length <= 3 ? 1 : 2) ? best.name : null;
}

export async function tryHandleWhatsAppCommand(
  deps: WhatsAppCommandDeps,
  event: WhatsAppOwnerInboundEvent,
  routedBot: BotRecord | null,
): Promise<boolean> {
  const command = /^\/([a-z]+)(?:\s+([\s\S]*))?$/i.exec(event.text.trim());
  if (!command) return false;
  const { whatsapp, approvals } = deps;
  const { account } = event;
  const receivedAt = whatsapp.store.turn(account, event.waMessageId)?.updatedAt ?? Date.now();
  const cmd = command[1]!.toLowerCase();
  const arg = (command[2] ?? '').trim();
  const say = async (message: string, bot: BotRecord | null = null): Promise<true> => {
    await whatsapp.sendToOwner(account, {
      message,
      ...(bot ? { botId: bot.id, botName: bot.name } : {}),
      priority: 'reply',
      includeLink: false,
    });
    return true;
  };

  if (!COMMANDS.includes(cmd)) {
    const nearest = nearestCommand(cmd);
    return nearest
      ? say(`I don’t know */${cmd}*. Did you mean */${nearest}*? Send */help* to see them all.`)
      : false;
  }

  const visible = deps.store
    .bots()
    .filter((bot) => deps.privacy.canSeeBot(account, bot.id))
    .map((bot) => ({ id: bot.id, name: bot.name }));
  const aliases = deps.aliasesByBot();
  const named = (name: string): BotRecord | null => {
    const normalized = name.replace(/^@/, '').toLowerCase();
    return (
      visible.find(
        (bot) =>
          bot.name.toLowerCase() === normalized ||
          (aliases.get(bot.id) ?? []).some((alias) => alias.toLowerCase() === normalized),
      ) ?? null
    );
  };
  const notFound = () => {
    const suggestion = suggestBotName(arg.replace(/^@/, ''), visible, aliases);
    return say(
      suggestion
        ? `I couldn’t find a bot named “${arg}”. Did you mean *${suggestion}*?`
        : `I couldn’t find a bot named “${arg}”. Send */bots* to see your bots.`,
    );
  };
  const defaultId = whatsapp.defaultBotIdOf(account);

  if (cmd === 'help') return say(WHATSAPP_HELP);

  if (cmd === 'bots') {
    if (!visible.length) return say('You do not have any bots yet. Create one in Botroom first.');
    const lines = visible.map((bot) => {
      const botAliases = aliases.get(bot.id) ?? [];
      const marker = bot.id === defaultId ? ' (default)' : '';
      const aliasText = botAliases.length ? ` · aliases: ${botAliases.join(', ')}` : '';
      return `- *${bot.name}*${marker}${aliasText}`;
    });
    return say(
      `*Your bots*\n${lines.join('\n')}\n\nStart with \`@BotName\` or run */default <bot>*.`,
    );
  }

  if (cmd === 'default') {
    if (!arg) {
      const current = visible.find((bot) => bot.id === defaultId);
      return say(
        current
          ? `Your default bot is *${current.name}*. Send */default <bot>* to change it, or */default auto* to use the latest bot.`
          : 'Default bot is set to automatic (latest bot). Send */default <bot>* to pick one.',
      );
    }
    if (/^(?:auto|none|clear|off)$/i.test(arg)) {
      whatsapp.updateOwnerPhone(account, { defaultBotId: null });
      return say('Default bot cleared. Plain messages now go to whichever bot you talked to last.');
    }
    const matched = named(arg);
    if (!matched) return notFound();
    whatsapp.updateOwnerPhone(account, { defaultBotId: matched.id });
    return say(`Default WhatsApp bot set to *${matched.name}*.`);
  }

  if (cmd === 'voice') {
    const mode = arg.toLowerCase();
    if (isVoiceMode(mode)) {
      whatsapp.updateOwnerPhone(account, { voiceReplies: mode });
      return say(`Voice replies: *${mode}*. ${VOICE_MODES[mode]}`);
    }
    const current = whatsapp.voiceRepliesOf(account);
    return say(
      `Voice replies: *${current}*. ${VOICE_MODES[current]}\nSend */voice auto*, */voice always* or */voice never* to change it.`,
    );
  }

  if (cmd === 'updates') {
    if (/^(?:on|off)$/i.test(arg))
      whatsapp.updateOwnerPhone(account, {
        followUps: arg.toLowerCase() === 'on',
      });
    return say(
      whatsapp.followUpsOf(account)
        ? 'Updates are *on*. Reminders, scheduled results and later answers from bots you talk to here arrive in this chat. Send */updates off* to stop them.'
        : 'Updates are *off*. You still get answers to messages you send here. Send */updates on* to get reminders and later results too.',
    );
  }

  if (cmd === 'pending') {
    const asks = approvals.listPending(account);
    if (!asks.length) return say('No pending approvals or questions right now.');
    const shown = asks.slice(0, 6);
    let left = asks.length;
    for (const ask of shown) if (await approvals.resend(account, ask, receivedAt)) left -= 1;
    if (left) await say(`${left} more ${left === 1 ? 'is' : 'are'} waiting in Botroom.`);
    return true;
  }

  if (cmd === 'stop') {
    const working = new Set(whatsapp.store.openTurns(account, 'working').map((turn) => turn.botId));
    let targets: BotRecord[];
    if (arg) {
      const matched = named(arg);
      if (!matched) return notFound();
      targets = [matched];
    } else {
      targets = visible.filter((bot) => working.has(bot.id) || deps.waitingOn(account, bot.id));
      if (!targets.length && routedBot) targets = [routedBot];
    }
    if (!targets.length)
      return say('Specify a bot to stop (for example */stop Chef*) or send */bots*.');
    const namesOf = (bots: readonly BotRecord[]) => bots.map((bot) => `*${bot.name}*`).join(', ');
    if (!deps.canStop)
      return say(`Stopping ${namesOf(targets)} isn’t available from WhatsApp here.`);
    const stopped: BotRecord[] = [];
    for (const bot of targets) if (await deps.stopBot(account, bot.id)) stopped.push(bot);
    const report = stopped.length
      ? `Stopped active work for ${namesOf(stopped)}.`
      : `${namesOf(targets)} isn’t working on anything right now.`;
    return say(report, targets.length === 1 ? targets[0]! : null).catch(() => true);
  }

  const view = whatsapp.view(account);
  const busy = new Set(whatsapp.store.openTurns(account, 'working').map((turn) => turn.botId));
  const working = visible.filter((bot) => busy.has(bot.id)).map((bot) => bot.name);
  const lines = [
    '*WhatsApp status*',
    `- Connection: ${view.status}${view.botPhone ? ` (${view.botPhone})` : ''}`,
    `- Default bot: ${visible.find((bot) => bot.id === defaultId)?.name ?? 'Auto (latest)'}`,
    `- Working on your messages: ${working.join(', ') || 'nobody right now'}`,
    `- Pending approvals/questions: ${approvals.listPending(account).length}`,
    `- Voice replies: ${view.voiceReplies}`,
    `- Updates: ${view.followUps ? 'on' : 'off'}`,
  ];
  if (view.lastError) lines.push(`- Last warning: ${view.lastError}`);
  return say(lines.join('\n'));
}
