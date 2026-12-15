import { useEffect, useState } from 'react';
import { Moon } from 'lucide-react';
import {
  newRequestId,
  setDreamExclusion,
  startDream,
  stopDream,
  undoDream,
  panelSnapshot,
  type Bot,
  type DreamJob,
  type Chat,
} from '@/data';
import { elapsedLabel } from '@/transcript';
import { canStartChats } from '@/sharing';
import { useWorkspace } from '@/workspace-context';
import { Disclosure, Group, Mono, Problem, Row } from '@/forms';
import { Section, TextAction } from '../rows';
import { useBusyAction as useAction } from '@/forms';
import { Confirm } from '../Confirm';
import { useSettingsNavigation } from '@/routes';
import { validZone } from './valid-zone';

const RUNNING = ['running', 'recovery_waiting'];

function DreamActionRow({
  bot,
  chatId,
  job,
  running,
  excluded,
  now,
  busy,
  onStart,
  onStop,
}: {
  bot: Bot;
  chatId: string | null;
  job: DreamJob | null;
  running: boolean;
  excluded: boolean;
  now: number;
  busy: boolean;
  onStart: () => void;
  onStop: () => void;
}) {
  if (!chatId) {
    return (
      <Row label="Dream now" help="Talk to this bot first to dream over this conversation">
        <OpenAChat bot={bot} />
      </Row>
    );
  }
  if (running && job) {
    return <RunningRow job={job} now={now} busy={busy} onStop={onStop} />;
  }
  if (excluded) return null;
  return <DreamNowRow busy={busy} onStart={onStart} />;
}

export function DreamSection({ bot }: { bot: Bot }) {
  const { state, chatId, openChat } = useWorkspace();
  const settings = useSettingsNavigation();
  const dream = panelSnapshot(state).dream;
  const job = dream?.jobs[0] ?? null;
  const running = !!job && RUNNING.includes(job.status);
  const chat = state.chats.find((item) => item.id === chatId && item.kind === 'desk');
  const lifecycle = chat?.lifecycle;
  const showExclusion = !!dream && !!lifecycle && chat?.access?.mine === true;
  const actions = useDreamActions(job, chat);
  const now = useNow(running);
  const zone = state.settings.timezone || 'UTC';

  return (
    <Section title="Dreaming">
      <Group>
        {showExclusion && (
          <ExclusionRow
            excluded={lifecycle.excluded}
            busy={actions.busy}
            onToggle={actions.toggleExclusion}
          />
        )}
        <DreamActionRow
          bot={bot}
          chatId={chatId}
          job={job}
          running={running}
          excluded={showExclusion && lifecycle.excluded}
          now={now}
          busy={actions.busy}
          onStart={actions.start}
          onStop={actions.stop}
        />
        {job && !running && (
          <LastReport job={job} zone={zone} onOpenChat={(id) => openChat(bot.id, id)} />
        )}
      </Group>
      <p className="px-1 text-xs text-muted-foreground">
        Nightly dreaming schedule lives in{' '}
        <button
          type="button"
          onClick={() => settings.open('general')}
          className="underline underline-offset-2 hover:text-foreground"
        >
          Settings → General
        </button>
        .
      </p>
      <Problem>{actions.problem}</Problem>
    </Section>
  );
}

function useDreamActions(job: DreamJob | null, chat: Chat | undefined) {
  const { chatId, refresh } = useWorkspace();
  const action = useAction();
  const thenRefresh = async (request: Promise<unknown>) => {
    await request.catch((reason) => {
      void refresh().catch(() => {});
      throw reason;
    });
    await refresh();
  };
  const start = () =>
    action.run(async () => {
      if (!chatId) throw new Error('Talk to this bot first.');
      await thenRefresh(startDream(chatId, newRequestId()));
    });
  const stop = () =>
    action.run(async () => {
      if (job) await thenRefresh(stopDream(job.id));
    });
  const toggleExclusion = () =>
    action.run(async () => {
      const lifecycle = chat?.lifecycle;
      if (!chat || !lifecycle) return;
      try {
        await setDreamExclusion(chat.id, {
          excluded: !lifecycle.excluded,
          expectedRevision: lifecycle.revision,
          actionId: newRequestId(),
        });
      } finally {
        await refresh().catch(() => {});
      }
    });
  return {
    busy: action.busy,
    problem: action.problem,
    start: () => void start(),
    stop: () => void stop(),
    toggleExclusion: () => void toggleExclusion(),
  };
}

function ExclusionRow({
  excluded,
  busy,
  onToggle,
}: {
  excluded: boolean;
  busy: boolean;
  onToggle: () => void;
}) {
  return (
    <Row
      label="This conversation"
      help={excluded ? 'Excluded from Dreaming' : 'Included in Dreaming'}
    >
      <TextAction disabled={busy} onClick={onToggle}>
        {excluded ? 'Include' : 'Exclude from Dreaming'}
      </TextAction>
    </Row>
  );
}

function RunningRow({
  job,
  now,
  busy,
  onStop,
}: {
  job: DreamJob;
  now: number;
  busy: boolean;
  onStop: () => void;
}) {
  const reason = job.report.reason;
  return (
    <Row
      label={
        <span className="flex items-center gap-2">
          <Moon aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.75} />
          Dreaming…
        </span>
      }
      help={
        <span className="tabular">
          {progressLabel(job)}
          {job.created ? ` · ${elapsedLabel(job.created, now)}` : ''}
          {typeof reason === 'string' && reason ? ` · ${reason}` : ''}
        </span>
      }
    >
      <TextAction onClick={onStop} disabled={busy}>
        {busy ? 'Stopping…' : 'Stop'}
      </TextAction>
    </Row>
  );
}

function DreamNowRow({ busy, onStart }: { busy: boolean; onStart: () => void }) {
  return (
    <Row label="Dream now" help="Distil new entries into notes">
      <TextAction onClick={onStart} disabled={busy}>
        {busy ? 'Starting…' : 'Start'}
      </TextAction>
    </Row>
  );
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function count(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

function scope(report: Record<string, unknown>) {
  const s =
    report.scope && typeof report.scope === 'object'
      ? (report.scope as Record<string, unknown>)
      : {};
  return {
    visited: count(s.visitedChats),
    total: typeof s.totalChats === 'number' ? s.totalChats : 0,
  };
}

function progressLabel(job: DreamJob): string {
  if (job.status === 'recovery_waiting') return 'Waiting to recover';
  const { total } = scope(job.report);
  return total
    ? `Reading ${total} ${total === 1 ? 'chat' : 'chats'}`
    : 'Reading new conversation entries';
}

function reportSummary(job: DreamJob): string[] {
  const r = job.report;
  const { visited, total } = scope(r);
  const lines = [
    `${visited} of ${plural(total, 'chat')} read · ${plural(count(r.covered), 'entry', 'entries')} covered · ${count(r.skipped)} skipped`,
    `${plural(count(r.notes), 'note change')} · ${plural(count(r.resolved), 'chat')} resolved`,
  ];
  const changed = Array.isArray(r.notes)
    ? r.notes.map((n) => {
        const note = n && typeof n === 'object' ? (n as Record<string, unknown>) : {};
        return typeof note.title === 'string' && note.title
          ? note.title
          : typeof note.id === 'string' && note.id
            ? note.id
            : 'Reconciled note';
      })
    : [];
  if (changed.length) lines.push(`Notes: ${changed.join('; ')}`);
  if (typeof r.reason === 'string' && r.reason) lines.push(r.reason);
  if (typeof r.notice === 'string' && r.notice) lines.push(r.notice);
  const failure =
    r.failure && typeof r.failure === 'object' ? (r.failure as Record<string, unknown>) : null;
  if (failure?.category === 'model_unavailable')
    lines.push('Dreaming’s model isn’t available. Choose another in Models.');
  else if (failure) lines.push('Dreaming didn’t finish.');
  if (failure && typeof failure.message === 'string' && failure.message)
    lines.push(failure.message);
  return lines;
}

function LastReport({
  job,
  zone,
  onOpenChat,
}: {
  job: DreamJob;
  zone: string;
  onOpenChat: (chatId: string) => void;
}) {
  const { refresh } = useWorkspace();
  const [asking, setAsking] = useState(false);
  const local = (at: number, style: Intl.DateTimeFormatOptions) =>
    new Date(at).toLocaleString(undefined, { timeZone: validZone(zone), ...style });
  const when = job.created ? local(job.created, { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const sources = [
    ...new Set(
      (Array.isArray(job.report.covered) ? job.report.covered : [])
        .map((s) => (s && typeof s === 'object' ? (s as Record<string, unknown>).chatId : null))
        .filter((id): id is string => typeof id === 'string'),
    ),
  ];
  const rollback = job.rollback ?? null;
  const count = rollback?.noteCount ?? 0,
    notes = count === 1 ? 'note' : `${count} notes`;
  const undone = rollback?.undoneAt
    ? `Undone · ${local(rollback.undoneAt, { day: 'numeric', month: 'short' })}`
    : null;
  const undo = async () => {
    try {
      await undoDream(job.id);
    } finally {
      await refresh().catch(() => {});
    }
  };
  return (
    <Row
      label="Last dream"
      help={undone ?? `${statusWord(job.status)}${when ? ` · ${when} (${validZone(zone)})` : ''}`}
      below={
        <>
          <div className="mt-2 flex flex-col gap-1.5 text-sm text-muted-foreground">
            {reportSummary(job).map((line) => (
              <p key={line}>{line}</p>
            ))}
            {undone && (
              <p>
                The {notes} from that dream {count === 1 ? 'is' : 'are'} undone.
              </p>
            )}
            {modelUnavailable(job) && (
              <div>
                <ModelsButton />
              </div>
            )}
            {sources.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {sources.map((id, i) => (
                  <TextAction key={id} onClick={() => onOpenChat(id)}>
                    Open source chat {i + 1}
                  </TextAction>
                ))}
              </div>
            )}
            {rollback?.available && (
              <div>
                <TextAction onClick={() => setAsking(true)}>Undo this dream</TextAction>
              </div>
            )}
            <Disclosure>
              <Mono>{JSON.stringify({ status: job.status, ...job.report }, null, 2)}</Mono>
            </Disclosure>
          </div>
          <Confirm
            open={asking}
            onOpenChange={setAsking}
            title={`Undo the ${notes} from this dream?`}
            confirmLabel="Undo this dream"
            destructive={false}
            description="Notes it changed go back to how they were, and notes it added are removed. Dreaming carries on from where it stopped reading."
            onConfirm={undo}
          />
        </>
      }
    />
  );
}

function OpenAChat({ bot }: { bot: Bot }) {
  const { openDesk } = useWorkspace();
  const action = useAction();
  if (!canStartChats(bot)) return null;
  return (
    <span className="flex flex-col items-end">
      <TextAction
        disabled={action.busy}
        onClick={() =>
          void action.run(async () => {
            await openDesk(bot.id);
          })
        }
      >
        {action.busy ? 'Opening…' : 'Open conversation'}
      </TextAction>
      {action.problem && <Problem>{action.problem}</Problem>}
    </span>
  );
}

function modelUnavailable(job: DreamJob): boolean {
  const failure = job.report.failure;
  return (
    !!failure &&
    typeof failure === 'object' &&
    (failure as Record<string, unknown>).category === 'model_unavailable'
  );
}

function ModelsButton() {
  const settings = useSettingsNavigation();
  return <TextAction onClick={() => settings.open('models')}>Open Models</TextAction>;
}

function statusWord(status: string): string {
  return (
    (
      {
        completed: 'Finished',
        failed: 'Failed',
        cancelled: 'Stopped',
        expired: 'Ran out of time',
      } as Record<string, string>
    )[status] ?? status.replaceAll('_', ' ')
  );
}
