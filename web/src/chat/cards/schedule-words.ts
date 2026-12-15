import { describeSchedule, type ScheduleChange, type Spec } from '@/data';
import { deviceZone } from './timezone-choices';

export function scheduleDescription(spec: Spec): string {
  if (spec.type !== 'once') return describeSchedule(spec);
  const at = typeof spec.at === 'number' || typeof spec.at === 'string' ? new Date(spec.at) : null;
  return `Once · ${at && !Number.isNaN(at.getTime()) ? at.toLocaleString() : 'unknown time'} (${deviceZone()})`;
}

const CHANGE_VERBS: Record<string, string> = {
  pause: 'Pause',
  resume: 'Resume',
  edit: 'Change',
  delete: 'Delete',
};

export function changeLine(change: ScheduleChange['changes'][number], zone: string | null) {
  const verb = Object.hasOwn(CHANGE_VERBS, change.action) ? CHANGE_VERBS[change.action]! : 'Change';
  const before = change.before,
    after = change.after;
  const what = before?.prompt || 'a schedule';
  if (change.action === 'edit' && before && after) {
    const was = describeSchedule(before.spec, zone),
      now = describeSchedule(after.spec, zone);
    const timing = was === now ? now : `${was} → ${now}`;
    return {
      verb,
      what,
      detail: after.prompt !== before.prompt ? `${timing} · new task: ${after.prompt}` : timing,
    };
  }
  return { verb, what, detail: before ? describeSchedule(before.spec, zone) : '' };
}
