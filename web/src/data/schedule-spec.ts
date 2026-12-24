import type { ScheduleSpecBody } from './api';

export type SpecLike = {
  type: string;
  time?: string | null;
  timezone?: string | null;
  minutes?: number | null;
  at?: unknown;
  days?: number[] | null;
  day?: number | 'last' | null;
  start?: string | null;
  end?: string | null;
  everyMinutes?: number | null;
  source?: { tool?: string | null; args?: Record<string, unknown> } | null;
  label?: string | null;
  workItemId?: string | null;
  delivery?: 'message' | 'call' | null;
  script?: { name: string } | null;
};

const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const WEEK = [1, 2, 3, 4, 5, 6, 0].map((day) => ({
  day,
  short: DAY_SHORT[day]!,
  letter: DAY_SHORT[day]!.slice(0, 1),
}));
export const WEEKDAYS = [1, 2, 3, 4, 5];
export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

const ordinal = (n: number) =>
  `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;

export function describeDays(days: readonly number[]): string {
  const list = [...new Set(days)].sort((a, b) => a - b);
  if (list.length === 7) return 'Every day';
  if (list.join() === '1,2,3,4,5') return 'Weekdays';
  if (list.join() === '0,6') return 'Weekends';
  if (!list.length) return 'No days';
  const contiguous = list.length > 2 && list.every((day, i) => i === 0 || day === list[i - 1]! + 1);
  return contiguous
    ? `${DAY_SHORT[list[0]!]}–${DAY_SHORT[list.at(-1)!]}`
    : list.map((day) => DAY_SHORT[day]).join(', ');
}

export function everyWords(minutes: number | null | undefined): string {
  if (!minutes || !Number.isFinite(minutes)) return 'Every ? minutes';
  if (minutes % 1440 === 0) return minutes === 1440 ? 'Every day' : `Every ${minutes / 1440} days`;
  if (minutes % 60 === 0) return minutes === 60 ? 'Every hour' : `Every ${minutes / 60} hours`;
  return `Every ${minutes} minutes`;
}

export function arrivalKind(spec: SpecLike): 'Mail watch' | 'Calendar watch' | 'To Do watch' {
  if (spec.source?.tool === 'calendar_read') return 'Calendar watch';
  return spec.source?.tool === 'ms_todo' ? 'To Do watch' : 'Mail watch';
}

export function describeArrival(spec: SpecLike): string {
  const args = spec.source?.args ?? {};
  const label = spec.label ?? 'your account';
  if (spec.source?.tool === 'calendar_read')
    return `calendar changes in ${label}${typeof args.query === 'string' ? ` matching “${args.query}”` : ''}`;
  if (spec.source?.tool === 'ms_todo') {
    const kind = args.status === 'completed' ? 'completed tasks' : 'tasks';
    return `new ${kind} in ${typeof args.list === 'string' ? `the ${args.list} list in Microsoft To Do` : label}`;
  }
  const query = (args.query ?? {}) as Record<string, string>;
  const parts = [
    query.from && `from ${query.from}`,
    query.subject && `about “${query.subject}”`,
    query.text && `matching “${query.text}”`,
  ].filter(Boolean);
  return `new mail in ${label}${parts.length ? ` ${parts.join(' ')}` : ''}`;
}

export function describeSchedule(spec: SpecLike, workspaceZone: string | null = null): string {
  const zone = spec.timezone && spec.timezone !== workspaceZone ? ` · ${spec.timezone}` : '';
  const suffix = `${spec.script ? ` · runs ${spec.script.name} first` : ''}${spec.delivery === 'call' ? ' · call me' : ''}`;
  if (spec.type === 'arrival_watch')
    return `Watch · ${describeArrival(spec)} · ${everyWords(spec.everyMinutes).toLowerCase()}`;
  if (spec.type === 'daily') return `Daily at ${spec.time ?? '?'}${zone}${suffix}`;
  if (spec.type === 'weekly')
    return `${describeDays(spec.days ?? [])} at ${spec.time ?? '?'}${zone}${suffix}`;
  if (spec.type === 'monthly')
    return `Monthly on the ${spec.day === 'last' ? 'last day' : typeof spec.day === 'number' ? ordinal(spec.day) : '?'} at ${spec.time ?? '?'}${zone}${suffix}`;
  if (spec.type === 'interval') {
    if (spec.days && spec.start && spec.end)
      return `${everyWords(spec.minutes)} · ${describeDays(spec.days)} ${spec.start}–${spec.end}${zone}${suffix}`;
    return `${everyWords(spec.minutes)}${suffix}`;
  }
  const at = typeof spec.at === 'string' || typeof spec.at === 'number' ? new Date(spec.at) : null;
  return at && Number.isFinite(at.getTime())
    ? `Once · ${at.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}${suffix}`
    : `Once${suffix}`;
}

export function specZone(spec: SpecLike): string | undefined {
  return ['daily', 'weekly', 'monthly'].includes(spec.type) ||
    (spec.type === 'interval' && spec.days)
    ? (spec.timezone ?? undefined)
    : undefined;
}

export type Repeat = 'daily' | 'weekly' | 'monthly' | 'interval' | 'once';
export type ScheduleForm = {
  repeat: Repeat;
  time: string;
  days: number[];
  day: string;
  minutes: string;
  windowed: boolean;
  start: string;
  end: string;
  at: string;
  zone: string;
  callMe: boolean;
};

export function emptyForm(zone: string): ScheduleForm {
  return {
    repeat: 'daily',
    time: '09:00',
    days: [...WEEKDAYS],
    day: '1',
    minutes: '60',
    windowed: false,
    start: '08:00',
    end: '18:00',
    at: '',
    zone,
    callMe: false,
  };
}

const pad = (n: number) => String(n).padStart(2, '0');
function localInput(at: unknown): string {
  const date = typeof at === 'string' || typeof at === 'number' ? new Date(at) : null;
  if (!date || !Number.isFinite(date.getTime())) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formFromSpec(spec: SpecLike, fallbackZone: string): ScheduleForm {
  const base = { ...emptyForm(spec.timezone ?? fallbackZone), callMe: spec.delivery === 'call' };
  if (spec.type === 'daily') return { ...base, repeat: 'daily', time: spec.time ?? base.time };
  if (spec.type === 'weekly')
    return {
      ...base,
      repeat: 'weekly',
      time: spec.time ?? base.time,
      days: spec.days?.length ? [...spec.days] : base.days,
    };
  if (spec.type === 'monthly')
    return {
      ...base,
      repeat: 'monthly',
      time: spec.time ?? base.time,
      day: spec.day === null || spec.day === undefined ? base.day : String(spec.day),
    };
  if (spec.type === 'interval') {
    const { days, start, end } = spec;
    const window =
      days && start && end ? { windowed: true, days: [...days], start, end } : { windowed: false };
    return { ...base, repeat: 'interval', minutes: String(spec.minutes ?? 60), ...window };
  }
  return { ...base, repeat: 'once', at: localInput(spec.at) };
}

export function specFromForm(form: ScheduleForm): ScheduleSpecBody {
  const zone = form.zone.trim();
  const delivery = form.callMe ? ({ delivery: 'call' } as const) : {};
  if (form.repeat === 'once') {
    const at = new Date(form.at);
    if (!form.at || !Number.isFinite(at.getTime())) throw new Error('Choose a date and time.');
    return { type: 'once', at: at.toISOString(), ...delivery };
  }
  if (form.repeat === 'interval') {
    const minutes = Number(form.minutes);
    if (!Number.isInteger(minutes) || minutes < 5) throw new Error('Choose at least 5 minutes.');
    if (!form.windowed) return { type: 'interval', minutes, ...delivery };
    if (!form.days.length) throw new Error('Choose at least one day.');
    if (form.start === form.end) throw new Error('Choose an end time different from the start.');
    return {
      type: 'interval',
      minutes,
      days: [...form.days].sort((a, b) => a - b),
      start: form.start,
      end: form.end,
      timezone: zone,
      ...delivery,
    };
  }
  if (!form.time) throw new Error('Choose a time.');
  if (form.repeat === 'daily')
    return { type: 'daily', time: form.time, timezone: zone, ...delivery };
  if (form.repeat === 'weekly') {
    if (!form.days.length) throw new Error('Choose at least one day.');
    return {
      type: 'weekly',
      days: [...form.days].sort((a, b) => a - b),
      time: form.time,
      timezone: zone,
      ...delivery,
    };
  }
  return {
    type: 'monthly',
    day: form.day === 'last' ? 'last' : Number(form.day),
    time: form.time,
    timezone: zone,
    ...delivery,
  };
}

export function scheduleTitle(prompt: string): string {
  return /^Run the "(.+?)" routine you had in /.exec(prompt)?.[1] ?? prompt;
}

export function bodyFromSpec(spec: SpecLike): ScheduleSpecBody | null {
  try {
    return specFromForm(formFromSpec(spec, spec.timezone ?? 'UTC'));
  } catch {
    return null;
  }
}
