import { useRef, useState } from 'react';
import { errorMessage, runDoctor, setDoctor } from '@/data';
import {
  ago,
  clock,
  nightlyLast,
  nightlyState,
  type Nightly,
  type DoctorPage as Page,
} from './doctor';
import { Link } from '@tanstack/react-router';
import { ChevronLeft, Stethoscope } from 'lucide-react';
import { cn } from '@/lib';
import { useWorkspace } from '@/workspace-context';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { useSettingsNavigation } from '@/routes';

export function Header({
  page,
  narrow,
  zone,
  now,
  onChanged,
}: {
  page: Page | null;
  narrow: boolean;
  zone: string | null;
  now: number;
  onChanged: () => Promise<void>;
}) {
  const { enabled, optimistic, running, ranNow, problem, runNow, change } = useDoctorControls(
    page,
    onChanged,
  );
  const { checked, next } = timingWords(page?.heartbeat, enabled, zone, now);
  return (
    <header
      className={cn(
        'shrink-0 px-4 pt-[env(safe-area-inset-top)]',
        narrow && 'border-b border-border',
      )}
    >
      <div
        className={cn(
          'relative flex h-16 items-center',
          !narrow && 'mx-auto max-w-[720px] px-2 sm:px-6',
        )}
      >
        {narrow && (
          <Link
            to="/"
            aria-label="All bots"
            className="absolute left-0 flex size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ChevronLeft className="size-5" strokeWidth={1.75} />
          </Link>
        )}
        <div className={cn('flex min-w-0 flex-1 items-center gap-2.5', narrow && 'pl-10')}>
          <Stethoscope
            aria-hidden
            className="size-5 shrink-0 text-muted-foreground"
            strokeWidth={1.75}
          />
          <h1 id="doctor-heading" className="text-lg font-semibold tracking-tight">
            Doctor
          </h1>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void runNow()}
            disabled={running}
            className="h-8 rounded-[10px] border border-border px-3 text-sm text-foreground transition-colors duration-[120ms] hover:bg-accent disabled:opacity-50"
          >
            {running ? 'Checking…' : 'Run now'}
          </button>
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <span aria-hidden>{enabled ? 'On' : 'Off'}</span>
            <Switch
              checked={enabled}
              disabled={optimistic !== null}
              aria-label="Retry failed replies automatically"
              onCheckedChange={(value) => void change(value)}
            />
          </label>
        </div>
      </div>
      <p
        className={cn(
          'pb-3 text-sm text-muted-foreground',
          !narrow && 'mx-auto max-w-[720px] px-2 sm:px-6',
          narrow && 'text-center',
        )}
      >
        {checked}
        <span aria-hidden> · </span>
        {next}
      </p>
      {ranNow && (
        <p
          className={cn(
            'pb-2 text-sm text-muted-foreground',
            !narrow && 'mx-auto max-w-[720px] px-2 sm:px-6',
          )}
        >
          {ranNow}
        </p>
      )}
      {page?.nightly && (
        <NightlyLine
          nightly={page.nightly}
          narrow={narrow}
          zone={zone}
          now={now}
          onChanged={onChanged}
        />
      )}
      {problem && (
        <p
          role="alert"
          className={cn(
            'pb-3 text-sm text-destructive',
            !narrow && 'mx-auto max-w-[720px] px-2 sm:px-6',
          )}
        >
          {problem}
        </p>
      )}
    </header>
  );
}

function useDoctorControls(page: Page | null, onChanged: () => Promise<void>) {
  const { state, refresh } = useWorkspace();
  const [optimistic, setOptimistic] = useState<boolean | null>(null);
  const [problem, setProblem] = useState('');
  const enabled = optimistic ?? page?.settings.enabled ?? state.doctorSettings?.enabled ?? true;
  const revision = page?.settings.revision ?? state.doctorSettings?.revision ?? 0;
  const change = async (next: boolean) => {
    if (optimistic !== null) return;
    setOptimistic(next);
    setProblem('');
    try {
      await setDoctor({ enabled: next, expectedRevision: revision });
      await Promise.all([onChanged(), refresh()]);
    } catch (error) {
      setProblem(errorMessage(error));
      await Promise.allSettled([onChanged()]);
    } finally {
      setOptimistic(null);
    }
  };
  const [running, setRunning] = useState(false);
  const [ranNow, setRanNow] = useState<string | null>(null);
  const runNow = async () => {
    if (running) return;
    setRunning(true);
    setProblem('');
    setRanNow(null);
    try {
      const result = await runDoctor();
      const counts = result.ranNow;
      const checked = counts.checked;
      setRanNow(
        checked === 0
          ? 'Run now: no failed replies in the last three days to look at.'
          : `Run now: checked ${checked} failed ${checked === 1 ? 'reply' : 'replies'}, found ${counts.found}, retried ${counts.retried}.`,
      );
      await onChanged();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setRunning(false);
    }
  };
  return { enabled, optimistic, running, ranNow, problem, runNow, change };
}

function timingWords(
  heartbeat: Page['heartbeat'] | undefined,
  enabled: boolean,
  zone: string | null,
  now: number,
) {
  const checked = heartbeat?.lastCheckAt
    ? `Last checked ${ago(heartbeat.lastCheckAt, now)}`
    : 'Not checked yet';
  const next = !enabled
    ? 'Failed replies are not retried'
    : heartbeat?.nextDueAt
      ? `Next retry ${clock(heartbeat.nextDueAt, zone, now)}`
      : 'Nothing to do';
  return { checked, next };
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function NightlyLine({
  nightly,
  narrow,
  zone,
  now,
  onChanged,
}: {
  nightly: Nightly;
  narrow: boolean;
  zone: string | null;
  now: number;
  onChanged: () => Promise<void>;
}) {
  const settings = useSettingsNavigation();
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const save = async () => {
    if (inFlight.current || draft === null) return;
    if (!TIME.test(draft) || draft === nightly.time) {
      setDraft(null);
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setProblem('');
    try {
      await setDoctor({ nightlyTime: draft, expectedRevision: nightly.revision });
      await onChanged();
    } catch (error) {
      setProblem(errorMessage(error));
      await onChanged().catch(() => undefined);
    } finally {
      setDraft(null);
      setSaving(false);
      inFlight.current = false;
    }
  };
  const status = nightlyState(nightly.status);
  const note =
    status === 'needs_timezone'
      ? null
      : status === 'off'
        ? 'Not running while the doctor is off'
        : nightly.last
          ? nightlyLast(nightly.last, zone, now)
          : null;
  return (
    <div
      className={cn(
        'pb-3 text-sm text-muted-foreground',
        !narrow && 'mx-auto max-w-[720px] px-2 sm:px-6',
      )}
    >
      <div
        className={cn('flex flex-wrap items-center gap-x-2 gap-y-1.5', narrow && 'justify-center')}
      >
        <label htmlFor="nightly-time">Nightly checkup</label>
        <Input
          id="nightly-time"
          type="time"
          required
          value={draft ?? nightly.time}
          disabled={saving}
          aria-invalid={!!problem}
          aria-describedby={problem ? 'nightly-problem' : undefined}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => void save()}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void save();
            } else if (event.key === 'Escape') setDraft(null);
          }}
          className="tabular h-8 w-[7.5rem] text-foreground"
        />
        {note && !narrow && (
          <>
            <span aria-hidden>·</span>
            <span>{note}</span>
          </>
        )}
      </div>
      {note && narrow && <p className="pt-1.5 text-center">{note}</p>}
      {status === 'needs_timezone' && (
        <p className={cn('pt-1.5', narrow && 'text-center')}>
          <button
            type="button"
            onClick={() => settings.open('general')}
            className="underline decoration-border underline-offset-2 hover:text-foreground hover:decoration-foreground"
          >
            Set the workspace timezone in Settings
          </button>{' '}
          to run the nightly checkup
        </p>
      )}
      {problem && (
        <p id="nightly-problem" role="alert" className="pt-1.5 text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}
