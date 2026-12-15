import {
  describeArrival,
  everyWords,
  specZone,
  panelSnapshot,
  standingOf,
  standingSentence,
  type ScheduleProposal,
} from '@/data';
import { scheduleDescription } from './schedule-words';

const WATCHED: Readonly<Record<string, string>> = {
  calendar_read: 'your calendar',
  ms_todo: 'your Microsoft To Do',
};
const sentence = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

function savedLine(proposal: ScheduleProposal, state: Parameters<typeof panelSnapshot>[0]): string {
  const saved = panelSnapshot(state).schedules.find(
    (s) => s.chatId === proposal.chatId && s.prompt === proposal.prompt,
  );
  const next = saved ? saved.nextDue : (proposal.occurrences[0] ?? null);
  const zone = specZone(proposal.spec) ?? state.settings.timezone ?? undefined;
  const when = next
    ? new Date(next).toLocaleString(undefined, {
        timeZone: zone,
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;
  return `Saved.${when ? ` Next run ${when}.` : ''} The result posts in this conversation.`;
}

export function watchEyebrow(proposal: ScheduleProposal, botName: string) {
  return `${botName} wants to watch ${WATCHED[proposal.spec.source?.tool ?? ''] ?? 'your mail'}`;
}

function arrivalWords(proposal: ScheduleProposal) {
  return `${describeArrival(proposal.spec)} · ${everyWords(proposal.spec.everyMinutes).toLowerCase()}`;
}

export function settledProposal(
  proposal: ScheduleProposal,
  approved: boolean,
  state: Parameters<typeof panelSnapshot>[0],
) {
  const outcome = approved ? 'You approved' : 'You denied';
  if (proposal.spec.type === 'arrival_watch')
    return {
      verb: `${outcome} a watch`,
      what: sentence(arrivalWords(proposal)),
      detail: approved
        ? 'I’ll watch for it. You can pause or remove it in Work.'
        : 'No watch was started.',
    };
  return {
    verb: `${outcome} a schedule`,
    what: `${proposal.prompt} · ${scheduleDescription(proposal.spec)}`,
    detail: approved ? savedLine(proposal, state) : 'No schedule was created.',
  };
}

export function upcomingTimes(proposal: ScheduleProposal, expired: boolean): string[] {
  if (proposal.spec.type === 'interval' && !expired)
    return [1, 2, 3].map((n) => `${n * (proposal.spec.minutes ?? 0)} minutes after approval`);
  const timeZone =
    proposal.spec.type === 'daily' ? (proposal.spec.timezone ?? undefined) : undefined;
  return proposal.occurrences.map((at) =>
    new Date(at).toLocaleString(undefined, {
      timeZone,
      timeZoneName: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }),
  );
}

export function watchPromise(proposal: ScheduleProposal) {
  return (
    standingSentence(standingOf(proposal.spec)) ??
    'It opens no new permissions and will ask before sending or changing anything outside.'
  );
}
