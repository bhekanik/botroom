import type { RequestMessage } from './request-message.ts';

type VoiceRunLike = { id: string; rootRunId: string; requestId: string };
type VoiceRunDb = { prepare: (sql: string) => { get: (id: string) => unknown } };

const LIVE_VOICE_CALL_SECTION =
  '<live_voice_call>\nThe person is waiting on a live phone call right now for this reply. Gather the key facts quickly using parallel tool calls in as few rounds as possible, aiming to finish within 15 to 30 seconds and never exceeding 60 seconds. Skip exhaustive sweeps or paginating through old messages unless specifically asked; check the primary sources once and summarize what matters now. Use connected Botroom tools first (for example ms_todo for reading tasks); when a paired computer CLI is needed for a write or unsupported operation, batch any syntax check and action instead of chaining sequential --help commands one per turn. When a connected app or calendar returns usage_cap, not_available, or not_allowed, stop immediately and report that limit clearly instead of probing paired computers for alternate CLIs or leasing a cloud computer (cloud_acquire) to open a signed-in web app. If the question is about a Botroom work item, brief, schedule, memory, or teammate bot, answer strictly from Botroom’s own ledger, journal, knowledge, schedule, and bot tools — never run public web searches or paired computer shell commands to decode internal workspace wording, and if a spoken phrase looks like a misheard or clipped ledger note, inspect the exact work-item or journal text once and explain what it actually means in plain words. If the person says an item from the brief or pending list is already sorted, handled, paid, or dismissed — or defers it ("leave that to me", "I\'ll sort it") or asks to stop reminding them about it — record or close that work item (or notify the owning teammate bot) right away without extra searches. Write a concise, spoken-ready summary of the top items and key facts in plain sentences rather than a long Markdown report; if deeper detail is useful, offer to follow up in chat.\n</live_voice_call>';

export function isVoiceCallRun(
  run: VoiceRunLike | null | undefined,
  db?: VoiceRunDb | null,
): boolean {
  if (!run) return false;
  if (run.requestId.startsWith('voice_')) return true;
  if (
    !db ||
    run.rootRunId === run.id ||
    !run.requestId.startsWith('delegate-') ||
    /^delegate-(?:task|slice|result)-/.test(run.requestId)
  ) {
    return false;
  }
  const root = db.prepare('SELECT requestId FROM runs WHERE id=?').get(run.rootRunId) as
    | { requestId?: string | null }
    | undefined;
  return Boolean(root?.requestId?.startsWith('voice_'));
}

export function withVoiceCallSection(
  messages: RequestMessage[],
  isVoiceTurn: boolean,
): RequestMessage[] {
  if (!isVoiceTurn || messages[0]?.role !== 'system') return messages;
  return [
    {
      ...messages[0],
      sections: { ...messages[0].sections, voice_call: LIVE_VOICE_CALL_SECTION },
    },
    ...messages.slice(1),
  ];
}
