import { toolEffect } from './effects.ts';
import type { ToolArgs } from './tool-sinks.ts';

export const VOICE_LOOKUP_REQUEST_PREFIX = 'voice_lookup_';
export const VOICE_ACT_REQUEST_PREFIX = 'voice_act_';
export const CALL_SUMMARY_REQUEST_PREFIX = 'call_summary_';

type RunLike = { id?: string; rootRunId: string; requestId?: string };
type RunDb = { prepare: (sql: string) => { get: (id: string) => unknown } };

const ALLOWED_VOICE_LOOKUP_ACTIONS: ReadonlySet<string> = Object.freeze(
  new Set(['inspect', 'web_read', 'file_read', 'file_list']),
);

const BLOCKED_VOICE_LOOKUP_TOOLS: ReadonlySet<string> = Object.freeze(
  new Set([
    'ask_user',
    'resolve_user_request',
    'propose_task_card',
    'propose_goal',
    'show_html',
    'publish_page',
    'request_credential',
    'helper_run',
    'helper_report',
    'helper_steer',
    'work_unwatch',
  ]),
);

function rootRequestId(run: RunLike | null | undefined, db?: RunDb | null): string | null {
  if (!run) return null;
  if ((run.id && run.rootRunId === run.id) || !db) return run.requestId ?? null;
  const root = db.prepare('SELECT requestId FROM runs WHERE id=?').get(run.rootRunId) as
    | { requestId?: string | null }
    | undefined;
  return root?.requestId ?? run.requestId ?? null;
}

export function isVoiceLookupRun(run: RunLike | null | undefined, db?: RunDb | null): boolean {
  if (!run) return false;
  if (run.requestId?.startsWith(VOICE_LOOKUP_REQUEST_PREFIX)) return true;
  return Boolean(rootRequestId(run, db)?.startsWith(VOICE_LOOKUP_REQUEST_PREFIX));
}

export function isVoiceActionRun(run: RunLike | null | undefined, db?: RunDb | null): boolean {
  if (!run) return false;
  if (run.requestId?.startsWith(VOICE_ACT_REQUEST_PREFIX)) return true;
  return Boolean(rootRequestId(run, db)?.startsWith(VOICE_ACT_REQUEST_PREFIX));
}

export function isCallSummaryRun(run: RunLike | null | undefined, db?: RunDb | null): boolean {
  if (!run) return false;
  if (run.requestId?.startsWith(CALL_SUMMARY_REQUEST_PREFIX)) return true;
  return Boolean(rootRequestId(run, db)?.startsWith(CALL_SUMMARY_REQUEST_PREFIX));
}

export function voiceLookupToolRefusal(name: string, args: ToolArgs): string | null {
  if (BLOCKED_VOICE_LOOKUP_TOOLS.has(name)) {
    return `${name} is disabled during a read-only live call lookup. Answer the caller's question using read-only tools only; any actions, updates, or follow-ups run after the call ends unless the caller explicitly asked to do them right now.`;
  }
  let action: string;
  try {
    action = toolEffect(name, args).action;
  } catch {
    return `${name} is not allowed during a read-only live call lookup.`;
  }
  if (!ALLOWED_VOICE_LOOKUP_ACTIONS.has(action)) {
    return `${name} is disabled during a read-only live call lookup. Answer the caller's question using read-only tools only; any actions, updates, or follow-ups run after the call ends unless the caller explicitly asked to do them right now.`;
  }
  return null;
}

export function assertVoiceLookupAllowed(
  run: RunLike | null | undefined,
  db: RunDb | null | undefined,
  name: string,
  args: ToolArgs,
): void {
  if (!isVoiceLookupRun(run, db)) return;
  const refusal = voiceLookupToolRefusal(name, args);
  if (refusal) throw new Error(refusal);
}
