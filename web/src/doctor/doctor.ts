import { dateInfo, type Chat, type WorkspaceState } from '@/data';
import type {
  Doctor,
  DoctorCase as Detail,
} from '../../../contracts/generated/client.generated.mjs';

export type DoctorView = NonNullable<Chat['doctor']>;

export type DoctorSettings = NonNullable<WorkspaceState['doctorSettings']>;

const STATUS_NAMES = [
  'waiting',
  'retrying',
  'healed',
  'gave_up',
  'not_retried',
  'superseded',
  'stopped',
  'skipped',
  'off',
] as const;
export type CaseStatus = (typeof STATUS_NAMES)[number];
const DECISIONS = ['rerun', 'done', 'unfinished'] as const;
export type JudgeDecision = (typeof DECISIONS)[number];
export type { Doctor as DoctorPage } from '../../../contracts/generated/client.generated.mjs';
export type DoctorCase = Detail['case'];
export type CaseDetail = Detail;
export type DoctorEvent = Detail['events'][number];
export type Nightly = NonNullable<Doctor['nightly']>;
export const nightlyState = (status: string) =>
  status === 'on' || status === 'needs_timezone' ? status : 'off';

export const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'waiting', label: 'Waiting' },
  { id: 'healed', label: 'Healed' },
  { id: 'gave_up', label: 'Gave up' },
  { id: 'not_retried', label: 'Not retried' },
  { id: 'judged', label: 'Judged' },
] as const;
export type FilterId = (typeof FILTERS)[number]['id'];

export const doctorKey = (filter: FilterId) => ['doctor', filter] as const;
export const doctorQuery = (filter: FilterId, cursor: string | null) => {
  const query = new URLSearchParams();
  if (filter !== 'all') query.set('status', filter);
  if (cursor) query.set('cursor', cursor);
  return query.toString();
};

const WHY = {
  tools: 'this reply had already started using tools',
  exhausted: 'it kept failing',
  changed: 'the last try failed for a different reason',
  interrupted: 'the last try was interrupted',
  limit: 'a used-up limit or credit won\u2019t clear by trying again',
  error: 'the retry could not start',
  newer: 'a newer message or retry replaced it',
  resolved: 'the conversation was resolved',
  cannot_send: 'the person can no longer send in this chat',
  asker: 'someone else now owns the turn',
  gone: 'the chat is gone',
  declined: 'you chose not to retry',
  later_handoff: 'a later hand-off to the same bot succeeded',
  not_allowed: 'this hand-off is no longer allowed',
  judged_done: 'dream judged it already done',
  judged_unfinished: 'dream noted it as unfinished in the bot\u2019s memory',
} satisfies Record<string, string>;
const whyText = (reason: string | null | undefined) =>
  reason !== null && reason !== undefined && Object.hasOwn(WHY, reason)
    ? WHY[reason as keyof typeof WHY]
    : 'it could not continue';

export function clock(
  timestamp: number | null,
  zone: string | null | undefined,
  now = Date.now(),
): string {
  const at = dateInfo(timestamp, zone, now);
  if (!at) return '';
  const today = dateInfo(now, zone, now);
  return at.key === today?.key ? at.time : `${at.label} ${at.time}`;
}

export function doctorLine(
  view: DoctorView,
  zone: string | null | undefined,
  now = Date.now(),
): string | null {
  switch (view.status) {
    case 'waiting':
      return view.nextAt ? `Botroom will try again at ${clock(view.nextAt, zone, now)}` : null;
    case 'retrying':
      return `Botroom is trying again (${view.attempts} of ${view.maxAttempts})`;
    case 'gave_up':
      return view.reason === 'exhausted'
        ? `Botroom tried ${view.attempts} times.`
        : `Botroom stopped retrying: ${whyText(view.reason)}.`;
    case 'not_retried':
      return `Botroom didn’t retry: ${whyText(view.reason)}.`;
    default:
      return null;
  }
}

const JUDGED_WORDS = {
  rerun: 'worth running again',
  done: 'already done',
  unfinished: 'still owed',
} satisfies Record<JudgeDecision, string>;
const judgedWord = (decision: string | null) => {
  const known = DECISIONS.find((name) => name === decision);
  return known ? JUDGED_WORDS[known] : 'for another look';
};
export function eventText(
  event: DoctorEvent,
  zone: string | null | undefined,
  max: number,
): string {
  const n = event.attempt ?? 0;
  switch (event.type) {
    case 'found':
      return `${event.by === 'nightly' ? 'Found by the nightly checkup' : event.by === 'judge' ? 'Found by dream\u2019s judgement' : 'Found a failed reply'}: ${event.failure ?? 'model error'}`;
    case 'not_eligible':
      return `Not retried: ${whyText(event.rule)}`;
    case 'not_retried':
      return `Not retried: ${whyText(event.reason)}`;
    case 'scheduled':
      return `Scheduled try ${n} of ${max} for ${clock(event.due ?? null, zone, event.at)}`;
    case 'attempt_started':
      return `Try ${n} started`;
    case 'run_started':
      return `Try ${n} is running`;
    case 'attempt_failed':
      return `Try ${n} failed: ${event.failure ?? 'model error'}`;
    case 'healed':
      return 'The reply went through';
    case 'gave_up':
      return event.reason === 'exhausted'
        ? `Gave up after ${max} tries`
        : `Stopped retrying: ${event.reason === 'limit' && event.failure ? event.failure : whyText(event.reason)}`;
    case 'superseded':
      return event.reason === 'later_handoff'
        ? 'Closed: a later hand-off to the same bot succeeded, so this one was not retried'
        : `Set aside: ${whyText(event.reason)}`;
    case 'judged':
      return `Dream judged this ${judgedWord(event.decision ?? null)}${event.saidWithheld ? ' (reason hidden: another person\u2019s private chat)' : event.said ? `: ${event.said}` : ''}${event.note === 'not_saved' && event.why === 'memory_full' ? ' · Kept as unfinished; the note wasn\u2019t saved because this bot\u2019s memory is full' : ''}`;
    case 'stopped':
      return 'Stopped by you';
    case 'skipped':
      return 'You chose not to retry';
    case 'switched_off':
      return 'Paused because the doctor was turned off';
    case 'resumed':
      return 'Looked at again because the doctor was turned on';
    case 'deferred':
      return `Try ${n} waited: the chat was busy`;
    case 'restarted':
      return `Try ${n} went back to waiting after a restart`;
    case 'switch':
      return event.enabled ? 'Doctor turned on' : 'Doctor turned off';
    default:
      return event.type.replace(/_/g, ' ');
  }
}

export function judgementLine(item: { judgement?: DoctorCase['judgement'] }): string | null {
  const judged = item.judgement;
  const decision = DECISIONS.find((name) => name === judged?.decision);
  if (!judged || !decision) return null;
  const word = `Dream: ${JUDGED_WORDS[decision]}`;
  return judged.withheld
    ? `${word} (reason hidden, private chat)`
    : judged.reason
      ? `${word}: ${judged.reason}`
      : word;
}

export function doctorBadge(settings: DoctorSettings | null | undefined, seen: number): number {
  if (!settings) return 0;
  return settings.waiting + ((settings.lastGaveUpAt ?? 0) > seen ? 1 : 0);
}

export function nightlyLast(
  last: NonNullable<Nightly['last']>,
  zone: string | null | undefined,
  now = Date.now(),
): string {
  const judged = last.judged ? `judged ${last.judged}` : null;
  const result =
    last.retried > 0
      ? `retried ${last.retried}`
      : last.found > 0
        ? `found ${last.found}, none retried`
        : judged
          ? null
          : 'nothing to do';
  return `Last nightly checkup ${clock(last.at, zone, now)} · ${[result, judged].filter(Boolean).join(' · ')}`;
}

export function ago(timestamp: number | null, now = Date.now()): string {
  if (timestamp === null) return '';
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000));
  if (seconds < 45) return 'just now';
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min ago`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)} h ago`;
  return `${Math.round(seconds / 86_400)} d ago`;
}

export const closedByLaterHandoff = (item: Pick<DoctorCase, 'status' | 'reason'>) =>
  item.status === 'superseded' && item.reason === 'later_handoff';
export const botLead = (item: Pick<DoctorCase, 'bot' | 'chat'>) =>
  item.bot?.name && item.bot.name !== item.chat?.title ? `${item.bot.name} · ` : '';
export const caseLine = (
  item: Pick<DoctorCase, 'status' | 'reason' | 'failure' | 'bot' | 'chat'> & {
    judgement?: DoctorCase['judgement'];
  },
) => {
  const bot = botLead(item),
    judged = judgementLine(item);
  return judged
    ? judged
    : closedByLaterHandoff(item)
      ? `Closed: a later hand-off to ${item.bot?.name ?? 'the same bot'} succeeded`
      : `${bot}${item.failure}`;
};

export const STATUS_LABEL = {
  waiting: 'Waiting',
  retrying: 'Trying now',
  healed: 'Healed',
  gave_up: 'Gave up',
  not_retried: 'Not retried',
  superseded: 'Set aside',
  stopped: 'Stopped',
  skipped: 'Skipped',
  off: 'Paused',
} satisfies Record<CaseStatus, string>;

export const statusLabel = (status: string) =>
  STATUS_LABEL[STATUS_NAMES.find((name) => name === status) ?? 'off'];
