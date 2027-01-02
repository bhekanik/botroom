import type { RealtimeVoiceRuntime } from './call-context.ts';
import { resolveScheduledOpening } from './voice-work-filter.ts';

const BRIEFING_NOTES_MS = 24 * 3_600_000;

export function latestBriefingNotes(
  runtime: RealtimeVoiceRuntime,
  account: string,
  chatId: string,
  botId: string,
  latestAssistantText: string | null,
): string | null {
  try {
    if (runtime.calls?.active(account)?.trigger === 'schedule') return null;
    const last = (runtime.calls?.recentForBot?.(account, botId) ?? [])
      .filter(
        (call) =>
          call.trigger === 'schedule' &&
          call.chatId === chatId &&
          Date.now() - call.createdAt <= BRIEFING_NOTES_MS,
      )
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    if (!last) return null;
    return (
      resolveScheduledOpening(
        { ...last, status: 'answered' },
        chatId,
        botId,
        last.reason ? latestAssistantText : null,
      ) ?? null
    );
  } catch {
    return null;
  }
}
