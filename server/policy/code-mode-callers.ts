import { TOOL_SINKS } from './tool-sinks.ts';
import type { ToolArgs } from './tool-sinks.ts';

export const CODE_MODE_DIRECT_ONLY: ReadonlySet<string> = Object.freeze(
  new Set([
    'code_mode',
    'ask_user',
    'user_requests',
    'request_credential',
    'propose_task_card',
    'propose_goal',
    'show_html',
    'helper_run',
    'helper_report',
    'helper_steer',
    'skill_load',
    'skill_file',
    'todo',
  ]),
);

const BLOCKED_VIAS: ReadonlySet<string> = Object.freeze(
  new Set(['connection_write', 'standing_action', 'public_research', 'outbound_phone']),
);

export function codeModeCallable(name: string, args?: ToolArgs | null): boolean {
  if (!name || CODE_MODE_DIRECT_ONLY.has(name)) return false;
  const entry = Object.hasOwn(TOOL_SINKS, name) ? TOOL_SINKS[name] : null;
  if (!entry) return false;
  if (entry.interactiveApproval || entry.ownComputer) return false;
  if ('creates' in entry && entry.creates) return false;
  if (entry.via && BLOCKED_VIAS.has(entry.via)) return false;
  if (entry.via === 'home_assistant') return args?.action !== 'call';
  return entry.sink === 'local_read' || entry.sink === 'net.read';
}

export function codeModeDirectOnlyReason(name: string): string {
  if (name === 'code_mode') return 'code_mode cannot call itself recursively.';
  return `${name} is a direct-only tool and cannot run inside code_mode. Return a structured plan from your script and call ${name} directly in your turn.`;
}
