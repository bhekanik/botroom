import type { Privacy } from '../../access/index.ts';
import type { WhatsAppOwnerInboundEvent, WhatsAppService } from '../../connectors/index.ts';
import { formatPendingAsk } from './whatsapp-approvals.ts';
import type { WhatsAppApprovalBridge } from './whatsapp-approvals.ts';

type BotRecord = { id: string; name: string };

export type WhatsAppCommandDeps = {
  whatsapp: WhatsAppService;
  store: {
    bots(): ReadonlyArray<BotRecord>;
    run?: (chatId: string) => { id: string; status: string } | null | undefined;
  };
  privacy: Pick<Privacy, 'canSeeBot' | 'ownsBot'>;
  desks: { ensure(botId: string, account: string): Promise<{ id: string }> };
  stopTree?: (chatId: string) => Promise<unknown> | unknown;
  approvals: WhatsAppApprovalBridge;
  aliasesByBot: () => Map<string, string[]>;
  botUrl: (botId: string) => string | null;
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

export async function tryHandleWhatsAppCommand(
  deps: WhatsAppCommandDeps,
  event: WhatsAppOwnerInboundEvent,
  defaultBot: BotRecord | null,
): Promise<boolean> {
  const raw = event.text.trim();
  if (!raw.startsWith('/')) return false;
  const parts = raw.slice(1).trim().split(/\s+/);
  const cmd = (parts[0] ?? '').toLowerCase();
  const arg = parts.slice(1).join(' ').trim();

  const visible = deps.store
    .bots()
    .filter((bot) => deps.privacy.canSeeBot(event.account, bot.id))
    .map((bot) => ({ id: bot.id, name: bot.name }));
  const aliases = deps.aliasesByBot();

  if (cmd === 'help') {
    await deps.whatsapp.sendToOwner(event.account, {
      message: [
        '*WhatsApp shortcuts*',
        '- `@BotName message` — talk to a specific bot',
        '- Swipe-reply — reply directly to that bot or approval',
        '- Send voice notes, photos, or documents',
        '- */bots* — list your bots',
        '- */default <bot>* — set your default bot (or */default auto*)',
        '- */pending* — view pending approvals and questions',
        '- */stop* — stop the active bot task',
        '- */status* — check connection and active work',
      ].join('\n'),
      priority: 'reply',
      includeLink: false,
    });
    return true;
  }

  if (cmd === 'bots') {
    if (!visible.length) {
      await deps.whatsapp.sendToOwner(event.account, {
        message: 'You do not have any bots yet. Create one in Botroom first.',
        priority: 'reply',
        includeLink: false,
      });
      return true;
    }
    const defaultId = deps.whatsapp.defaultBotIdOf(event.account);
    const lines = visible.map((bot) => {
      const botAliases = aliases.get(bot.id) ?? [];
      const marker = bot.id === defaultId ? ' (default)' : '';
      const aliasText = botAliases.length ? ` · aliases: ${botAliases.join(', ')}` : '';
      return `- *${bot.name}*${marker}${aliasText}`;
    });
    await deps.whatsapp.sendToOwner(event.account, {
      message: `*Your bots*\n${lines.join('\n')}\n\nStart with \`@BotName\` or run */default <bot>*.`,
      priority: 'reply',
      includeLink: false,
    });
    return true;
  }

  if (cmd === 'default') {
    if (!arg) {
      const currentId = deps.whatsapp.defaultBotIdOf(event.account);
      const current = visible.find((bot) => bot.id === currentId);
      await deps.whatsapp.sendToOwner(event.account, {
        message: current
          ? `Your default bot is *${current.name}*. Send */default <bot>* to change it, or */default auto* to use the latest bot.`
          : 'Default bot is set to automatic (latest bot). Send */default <bot>* to pick one.',
        priority: 'reply',
        includeLink: false,
      });
      return true;
    }
    if (/^(?:auto|none|clear|off)$/i.test(arg)) {
      deps.whatsapp.updateOwnerPhone(event.account, { defaultBotId: null });
      await deps.whatsapp.sendToOwner(event.account, {
        message: 'Default bot cleared. Plain messages now go to whichever bot you talked to last.',
        priority: 'reply',
        includeLink: false,
      });
      return true;
    }
    const normalized = arg.replace(/^@/, '').toLowerCase();
    const matched = visible.find(
      (bot) =>
        bot.name.toLowerCase() === normalized ||
        (aliases.get(bot.id) ?? []).some((alias) => alias.toLowerCase() === normalized),
    );
    if (!matched) {
      const suggestion = suggestBotName(normalized, visible, aliases);
      await deps.whatsapp.sendToOwner(event.account, {
        message: suggestion
          ? `I couldn’t find a bot named “${arg}”. Did you mean *${suggestion}*?`
          : `I couldn’t find a bot named “${arg}”. Send */bots* to see your bots.`,
        priority: 'reply',
        includeLink: false,
      });
      return true;
    }
    deps.whatsapp.updateOwnerPhone(event.account, { defaultBotId: matched.id });
    await deps.whatsapp.sendToOwner(event.account, {
      message: `Default WhatsApp bot set to *${matched.name}*.`,
      priority: 'reply',
      includeLink: false,
    });
    return true;
  }

  if (cmd === 'pending') {
    const asks = deps.approvals.listPending(event.account);
    if (!asks.length) {
      await deps.whatsapp.sendToOwner(event.account, {
        message: 'No pending approvals or questions right now.',
        priority: 'reply',
        includeLink: false,
      });
      return true;
    }
    const blocks = asks.slice(0, 6).map((ask) => {
      const header = `[${ask.botName}]`;
      return `${header}\n${formatPendingAsk(ask, deps.botUrl(ask.botId))}`;
    });
    await deps.whatsapp.sendToOwner(event.account, {
      message: blocks.join('\n\n'),
      priority: 'reply',
      includeLink: false,
    });
    return true;
  }

  if (cmd === 'stop') {
    let targetBot = defaultBot;
    if (arg) {
      const normalized = arg.replace(/^@/, '').toLowerCase();
      targetBot =
        visible.find(
          (bot) =>
            bot.name.toLowerCase() === normalized ||
            (aliases.get(bot.id) ?? []).some((alias) => alias.toLowerCase() === normalized),
        ) ?? null;
    }
    if (!targetBot) {
      await deps.whatsapp.sendToOwner(event.account, {
        message: 'Specify a bot to stop (for example */stop Chef*) or send */bots*.',
        priority: 'reply',
        includeLink: false,
      });
      return true;
    }
    if (!deps.stopTree) {
      await deps.whatsapp.sendToOwner(event.account, {
        message: `Stopping ${targetBot.name} isn’t available from WhatsApp here.`,
        priority: 'reply',
        includeLink: false,
      });
      return true;
    }
    const chat = await deps.desks.ensure(targetBot.id, event.account);
    await deps.stopTree(chat.id);
    await deps.whatsapp.sendToOwner(event.account, {
      message: `Stopped active work for *${targetBot.name}*.`,
      botId: targetBot.id,
      botName: targetBot.name,
      priority: 'reply',
      includeLink: false,
    });
    return true;
  }

  if (cmd === 'status') {
    const view = deps.whatsapp.view(event.account);
    const defaultId = deps.whatsapp.defaultBotIdOf(event.account);
    const defaultName = visible.find((bot) => bot.id === defaultId)?.name ?? 'Auto (latest)';
    const asks = deps.approvals.listPending(event.account);
    const lines = [
      '*WhatsApp status*',
      `- Connection: ${view.status}${view.botPhone ? ` (${view.botPhone})` : ''}`,
      `- Default bot: ${defaultName}`,
      `- Pending approvals/questions: ${asks.length}`,
    ];
    if (view.lastError) lines.push(`- Last warning: ${view.lastError}`);
    await deps.whatsapp.sendToOwner(event.account, {
      message: lines.join('\n'),
      priority: 'reply',
      includeLink: false,
    });
    return true;
  }

  return false;
}
