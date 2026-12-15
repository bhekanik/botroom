import type { Activity } from '@/faces';
import type { WorkspaceState } from '@/data';

const KEEP_MS = 120_000;
const patches = new Map<string, { activity: Activity; at: number }>();

export function recordActivity(botId: string, activity: Activity, at = Date.now()) {
  for (const [id, patch] of patches) if (at - patch.at > KEEP_MS) patches.delete(id);
  patches.set(botId, { activity, at });
}

export function patchBotActivity(
  state: WorkspaceState,
  botId: string,
  activity: Activity,
): WorkspaceState {
  if (!state.bots.some((bot) => bot.id === botId)) return state;
  return {
    ...state,
    bots: state.bots.map((bot) => (bot.id === botId ? { ...bot, activity } : bot)),
  };
}

export function withActivityPatches(state: WorkspaceState, requestStarted: number): WorkspaceState {
  let next = state;
  for (const [botId, patch] of patches)
    if (patch.at >= requestStarted) next = patchBotActivity(next, botId, patch.activity);
  return next;
}

export function resetActivityPatches() {
  patches.clear();
}
