import type { CSSProperties } from 'react';
import type { Bot } from '@/data';
import { useChangePulse } from '@/live';
import { COLOR_HEX } from '@/faces';
import { useWorkspace } from '@/workspace-context';

const BUSY = new Set(['thinking', 'writing', 'working', 'dreaming']);

export function useBotRowSignals(bot: Bot, selected: boolean) {
  const { state, activity, faces } = useWorkspace();
  const current = activity(bot.id);
  const ids = new Set(state.chats.filter((c) => c.botId === bot.id && !c.groupId).map((c) => c.id));
  const unread = (state.attention?.chats ?? []).reduce(
    (n, a) => n + (ids.has(a.chatId) ? a.unread : 0),
    0,
  );
  const waiting = bot.roster?.waiting ?? null;
  const pulse = useChangePulse((waiting?.count ?? 0) + unread, selected);
  const color = faces.get(bot.id)?.color;
  const pulseStyle: (CSSProperties & { '--bot': string }) | undefined =
    pulse && color ? { '--bot': COLOR_HEX[color] } : undefined;
  return {
    state,
    current,
    signal: bot.roster?.signal ?? null,
    waiting,
    pulse,
    pulseStyle,
    active: BUSY.has(current.state),
  };
}
