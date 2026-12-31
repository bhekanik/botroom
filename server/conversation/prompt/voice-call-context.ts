import { isVoiceLookupRun } from '../../policy/index.ts';
import type { RequestMessage } from './request-message.ts';

type VoiceRunLike = { id: string; rootRunId: string; requestId: string };
type VoiceRunDb = { prepare: (sql: string) => { get: (id: string) => unknown } };

const LIVE_VOICE_LOOKUP_SECTION =
  '<live_voice_call>\nThe person is on a live phone call right now and this is a silent read-only background lookup while the call continues. Gather only the key facts needed to answer their exact question using parallel read-only tool calls in at most 2 rounds, aiming to finish within 15 seconds. Do not call write, memory, calendar-edit, messaging, scheduling, computer, or teammate-delegation tools here — any actions, decisions, dismissals, or follow-ups from this call will run automatically after the call ends. Never call result_read to paginate long outputs, and never run exhaustive multi-day sweeps unless asked: for calendar checks, read today and tomorrow only. If the question is about a Botroom work item, brief, schedule, memory, or teammate bot, answer strictly from Botroom’s own ledger, journal, knowledge, schedule, and bot tools. Write 2 to 4 short, spoken-ready plain sentences with no Markdown headings, bullet dumps, or raw URLs.\n</live_voice_call>';

const LIVE_VOICE_CALL_SECTION =
  '<live_voice_call>\nThe person is waiting on a live phone call right now. Verify immediate authorisation from their own words before acting. Complete only the exact action or check they asked for using parallel tool calls in at most 2 tool rounds, aiming to finish within 15 to 25 seconds and never exceeding 40 seconds. Never call result_read to paginate long outputs during a live call, and never run exhaustive multi-day sweeps unless specifically asked: for calendar checks, read today and tomorrow only, and if a secondary calendar fails (tool_failed), note it briefly instead of running google_calendar_list and extra retries. Use connected Botroom tools first (for example ms_todo for reading tasks); when a paired computer CLI is needed for a write or unsupported operation, batch any syntax check and action instead of chaining sequential --help commands one per turn. When a connected app or calendar returns usage_cap, not_available, or not_allowed, stop immediately and report that limit clearly instead of probing paired computers for alternate CLIs or leasing a cloud computer (cloud_acquire) to open a signed-in web app. If the question is about a Botroom work item, brief, schedule, memory, or teammate bot, answer strictly from Botroom’s own ledger, journal, knowledge, schedule, and bot tools — never run public web searches or paired computer shell commands to decode internal workspace wording. Write 2 to 5 short, spoken-ready plain sentences with no Markdown headings, bullet dumps, or raw URLs; any remaining items from the call will be summarised and handled after hangup.\n</live_voice_call>';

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
  run?: VoiceRunLike | null,
  db?: VoiceRunDb | null,
): RequestMessage[] {
  if (!isVoiceTurn || messages[0]?.role !== 'system') return messages;
  const section = isVoiceLookupRun(run, db) ? LIVE_VOICE_LOOKUP_SECTION : LIVE_VOICE_CALL_SECTION;
  return [
    {
      ...messages[0],
      sections: { ...messages[0].sections, voice_call: section },
    },
    ...messages.slice(1),
  ];
}
