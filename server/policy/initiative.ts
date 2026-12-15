import { TOOL_SINKS } from './tool-sinks.ts';
import type { ToolSink } from './tool-sinks.ts';
import { HEARTBEAT_OWN_ACCOUNT_WRITES } from './connection-writes.ts';
import { toolEffect } from './policy.ts';

const STARTS_ANOTHER_RUN = new Set(['helper_run']);
const PASSES_A_FINDING = new Set(['message_bot']);
const ARMS_LATER_WORK = new Set(['work_watch', 'set_heartbeat', 'heartbeat_outcome']);
const HEARTBEAT_EXTRA_TOOLS = new Set([
  'work_watch',
  'watch_arrivals',
  'set_heartbeat',
  'heartbeat_outcome',
  'set_responsibility',
  'remember',
  'save_to_library',
  'propose_skill',
]);

function decidedAtCall(entry: ToolSink): boolean {
  if (entry.creates) return false;
  if (entry.via === 'home_assistant') return true;
  if (entry.via) return false;
  return entry.sink === 'net.read' && entry.dataClass !== 'public' && entry.ownAccount !== true;
}

export function initiativeAllows(name: string): boolean {
  const entry = Object.hasOwn(TOOL_SINKS, name) ? TOOL_SINKS[name] : null;
  if (!entry || name === 'starling_read') return false;
  if (entry.ownComputer === true) return true;
  if (entry.watchable?.route === 'connected_account') return true;
  if (decidedAtCall(entry)) return true;
  if (entry.via) return false;
  if (PASSES_A_FINDING.has(name)) return true;
  if (entry.sink === 'local_read') return !STARTS_ANOTHER_RUN.has(name);
  if (entry.sink === 'net.read') return entry.dataClass === 'public' || entry.ownAccount === true;
  if (entry.sink === 'state.change') {
    let effect;
    try {
      effect = toolEffect(name, {});
    } catch {
      return false;
    }
    return effect.resource === 'work' && !ARMS_LATER_WORK.has(name);
  }
  return false;
}

export function heartbeatAllows(name: string): boolean {
  return (
    initiativeAllows(name) ||
    HEARTBEAT_EXTRA_TOOLS.has(name) ||
    HEARTBEAT_OWN_ACCOUNT_WRITES.has(name)
  );
}

export function orientationAllows(name: string): boolean {
  return initiativeAllows(name) || name === 'set_heartbeat' || name === 'heartbeat_outcome';
}

export const INITIATIVE_TOOLS = Object.freeze(
  Object.keys(TOOL_SINKS).filter(initiativeAllows).sort(),
);

export const STANDING_REFUSAL =
  'This action is not approved for this run. Only an arrival run can use a standing action, and only one the person approved for its watch. Nothing was done.';

export const INITIATIVE_REFUSAL =
  'This run started itself. It can read, update its work, brief your own bots, use its own computer and send under a permission you already gave for that destination. A send to a new destination waits on a card for your yes. It cannot use your personal computer, change settings or write to a connected app. Nothing was done. End with run_outcome ask and name the action that needs the person.';

export const HEARTBEAT_REFUSAL =
  'This heartbeat run can read authorised sources, update work and watches, save notes, prepare reversible own-account drafts, private holds and tasks, and brief your own bots. External sends, external invites, personal computer actions and settings changes stay blocked or wait for an approval card. Nothing was done.';

export const ORIENTATION_REFUSAL =
  'This one-time heartbeat orientation beat is read-only. Inspect your responsibility and open work, then call set_heartbeat and heartbeat_outcome. Nothing was done.';

export function initiativeHandsOn(name: string): boolean {
  return initiativeAllows(name) && !PASSES_A_FINDING.has(name);
}

export function initiativeToolRefusal(
  name: string,
  options: { isDelegatedChild: boolean; isHeartbeat: boolean; isOrientation: boolean },
): string | null {
  if (options.isDelegatedChild) return initiativeHandsOn(name) ? null : INITIATIVE_REFUSAL;
  if (options.isOrientation) return orientationAllows(name) ? null : ORIENTATION_REFUSAL;
  if (options.isHeartbeat) return heartbeatAllows(name) ? null : HEARTBEAT_REFUSAL;
  return initiativeAllows(name) ? null : INITIATIVE_REFUSAL;
}
