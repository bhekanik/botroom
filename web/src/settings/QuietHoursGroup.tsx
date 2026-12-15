import { useCallback, useEffect, useState } from 'react';
import { Moon, Plus, X } from 'lucide-react';
import {
  ApiError,
  describeQuietWindow,
  errorMessage,
  readWorkspaceQuietHours,
  setWorkspaceQuietHours,
  type QuietWindow,
  type WorkspaceQuietHoursView,
} from '@/data';
import { Group, InlineError, Row, quietButton } from '@/forms';
import { useWorkspace } from '@/workspace-context';

const PRESETS: readonly { label: string; window: QuietWindow }[] = [
  {
    label: 'Sleep (22:30–07:00)',
    window: { kind: 'daily', start: '22:30', end: '07:00', label: 'Sleep' },
  },
  {
    label: 'Family (19:00–21:00)',
    window: { kind: 'daily', start: '19:00', end: '21:00', label: 'Family time' },
  },
  {
    label: 'Sabbath (Fri 17:00–Sat 19:00)',
    window: {
      kind: 'weekly',
      startDay: 5,
      start: '17:00',
      endDay: 6,
      end: '19:00',
      label: 'Sabbath',
    },
  },
];

const DAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

function scheduleKey(win: QuietWindow): string {
  return win.kind === 'daily'
    ? `daily-${win.start}-${win.end}`
    : `weekly-${win.startDay}-${win.start}-${win.endDay}-${win.end}`;
}

function windowRows(windows: QuietWindow[]) {
  const counts = new Map<string, number>();
  return windows.map((win) => {
    const key = JSON.stringify([scheduleKey(win), win.label]);
    const occurrence = (counts.get(key) ?? 0) + 1;
    counts.set(key, occurrence);
    return { win, key: `${key}-${occurrence}` };
  });
}

type Attempt = {
  revision: number;
  windows: QuietWindow[];
  custom: boolean;
  error: unknown;
};

type Schedule =
  | { status: 'loading' | 'failed'; attempt?: Attempt }
  | { status: 'ready'; data: WorkspaceQuietHoursView; error?: string };

function readableWindow(win: QuietWindow) {
  if (typeof win?.start !== 'string' || typeof win.end !== 'string') return false;
  if (win.label !== undefined && typeof win.label !== 'string') return false;
  return (
    win.kind === 'daily' ||
    (win.kind === 'weekly' && DAYS[win.startDay] !== undefined && DAYS[win.endDay] !== undefined)
  );
}

function checked(data: WorkspaceQuietHoursView) {
  if (
    !Number.isSafeInteger(data?.revision) ||
    data.revision < 0 ||
    !Array.isArray(data.windows) ||
    !data.windows.every(readableWindow)
  ) {
    throw new Error('Couldn’t load quiet hours.');
  }
  return data;
}

function matches(data: WorkspaceQuietHoursView, attempt: Pick<Attempt, 'revision' | 'windows'>) {
  return (
    data.revision > attempt.revision &&
    data.windows.length === attempt.windows.length &&
    data.windows.every((win, index) => {
      const expected = attempt.windows[index];
      return expected && scheduleKey(win) === scheduleKey(expected) && win.label === expected.label;
    })
  );
}

function recoveryMessage(data: WorkspaceQuietHoursView, attempt: Attempt) {
  if (data.revision !== attempt.revision) {
    return 'Quiet hours changed elsewhere. Check the saved hours before trying again.';
  }
  if (attempt.error instanceof ApiError && attempt.error.outcome === 'not_accepted') {
    return errorMessage(attempt.error);
  }
  return 'Couldn’t confirm your change. Check the saved hours before trying again.';
}

function useQuietHours() {
  const [schedule, setSchedule] = useState<Schedule>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState('');

  const saved = useCallback((data: WorkspaceQuietHoursView, custom: boolean) => {
    setSchedule({ status: 'ready', data });
    if (custom) {
      setAdding(false);
      setLabel('');
    }
  }, []);

  useEffect(() => {
    if (schedule.status !== 'loading') return;
    const { attempt } = schedule;
    let current = true;
    void readWorkspaceQuietHours()
      .then(checked)
      .then((data) => {
        if (!current) return;
        if (attempt && !matches(data, attempt)) {
          setSchedule({ status: 'ready', data, error: recoveryMessage(data, attempt) });
        } else {
          saved(data, attempt?.custom ?? false);
        }
      })
      .catch(() => {
        if (current) setSchedule({ status: 'failed', attempt });
      });
    return () => {
      current = false;
    };
  }, [schedule, saved]);

  const save = async (windows: QuietWindow[], custom = false) => {
    if (schedule.status !== 'ready' || busy) return;
    const { revision } = schedule.data;
    setBusy(true);
    try {
      const updated = checked(await setWorkspaceQuietHours(windows, revision));
      if (!matches(updated, { revision, windows }))
        throw new Error('Couldn’t confirm quiet hours.');
      saved(updated, custom);
    } catch (error) {
      setSchedule({ status: 'loading', attempt: { revision, windows, custom, error } });
    } finally {
      setBusy(false);
    }
  };

  const retry = () => {
    if (schedule.status === 'failed') setSchedule({ ...schedule, status: 'loading' });
  };
  return { schedule, busy, save, retry, adding, setAdding, label, setLabel };
}

function revealWarning(node: HTMLDivElement | null) {
  if (!node) return;
  node.focus({ preventScroll: true });
  node.scrollIntoView({ block: 'nearest' });
}

export function QuietHoursGroup() {
  const { state } = useWorkspace();
  const { schedule, busy, save, retry, adding, setAdding, label, setLabel } = useQuietHours();
  const [kind, setKind] = useState<'daily' | 'weekly'>('daily');
  const [startDay, setStartDay] = useState(5);
  const [endDay, setEndDay] = useState(6);
  const [start, setStart] = useState('22:30');
  const [end, setEnd] = useState('07:00');

  const locked = busy || schedule.status !== 'ready';
  const windows = schedule.status === 'ready' ? schedule.data.windows : [];

  const addCustom = () => {
    const next: QuietWindow =
      kind === 'daily'
        ? { kind: 'daily', start, end, ...(label.trim() ? { label: label.trim() } : {}) }
        : {
            kind: 'weekly',
            startDay,
            start,
            endDay,
            end,
            ...(label.trim() ? { label: label.trim() } : {}),
          };
    void save([...windows, next], true);
  };

  return (
    <Group title="Quiet hours">
      <Row
        label={
          <span className="inline-flex items-center gap-1.5">
            <Moon aria-hidden className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
            <span>All bots</span>
          </span>
        }
        help="Bots wait until these hours end to run their regular checks. You can add more quiet hours in each bot’s Details."
      >
        <button
          type="button"
          disabled={locked}
          onClick={() => setAdding((v) => !v)}
          className={quietButton}
        >
          <Plus aria-hidden className="mr-1 inline size-3" strokeWidth={1.75} />
          Add window
        </button>
      </Row>

      {schedule.status === 'ready' && schedule.error && (
        <div ref={revealWarning} tabIndex={-1} className="scroll-my-4 px-4 py-2">
          <InlineError message={schedule.error} className="px-0" />
        </div>
      )}

      {schedule.status === 'loading' ? (
        <Row label={<span role="status">Checking quiet hours…</span>} />
      ) : schedule.status === 'failed' ? (
        <Row label={<span role="alert">Couldn’t load quiet hours.</span>}>
          <button type="button" onClick={retry} className={quietButton}>
            Try again
          </button>
        </Row>
      ) : windows.length > 0 ? (
        windowRows(windows).map(({ win, key }, index) => {
          return (
            <Row key={key} label={describeQuietWindow(win)}>
              <button
                type="button"
                aria-label={`Remove ${describeQuietWindow(win)}`}
                disabled={busy}
                onClick={() => void save(windows.filter((_, i) => i !== index))}
                className={quietButton}
              >
                <X aria-hidden className="size-3.5" strokeWidth={1.75} />
              </button>
            </Row>
          );
        })
      ) : (
        <Row
          label="No quiet hours set for all bots"
          help="Pick a preset or add a custom window below."
        />
      )}

      {!state.settings.timezone && (
        <Row
          label="These hours follow UTC"
          help="Choose a workspace timezone above to use your local time."
        />
      )}

      <div className="flex flex-wrap gap-1.5 border-t border-border/50 px-4 py-2.5">
        {PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            disabled={
              locked || windows.some((win) => scheduleKey(win) === scheduleKey(preset.window))
            }
            onClick={() => void save([...windows, preset.window])}
            className="rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors enabled:hover:bg-accent enabled:hover:text-foreground disabled:opacity-50"
          >
            + {preset.label}
          </button>
        ))}
      </div>

      {adding && (
        <fieldset
          disabled={locked}
          className="min-w-0 flex flex-wrap items-end gap-2 border-t border-border/50 px-4 py-3 text-xs"
        >
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-muted-foreground">Type</span>
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as 'daily' | 'weekly')}
              className="h-7 rounded-[8px] border border-border bg-background px-2 text-xs"
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-muted-foreground">Label</span>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="h-7 w-28 rounded-[8px] border border-border bg-background px-2 text-xs"
            />
          </label>
          {kind === 'weekly' && (
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-muted-foreground">From day</span>
              <select
                value={startDay}
                onChange={(e) => setStartDay(Number(e.target.value))}
                className="h-7 rounded-[8px] border border-border bg-background px-2 text-xs"
              >
                {DAYS.map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-muted-foreground">Start</span>
            <input
              type="time"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              className="h-7 rounded-[8px] border border-border bg-background px-2 text-xs"
            />
          </label>
          {kind === 'weekly' && (
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-muted-foreground">To day</span>
              <select
                value={endDay}
                onChange={(e) => setEndDay(Number(e.target.value))}
                className="h-7 rounded-[8px] border border-border bg-background px-2 text-xs"
              >
                {DAYS.map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-muted-foreground">End</span>
            <input
              type="time"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              className="h-7 rounded-[8px] border border-border bg-background px-2 text-xs"
            />
          </label>
          <button type="button" disabled={busy} onClick={addCustom} className={quietButton}>
            Save
          </button>
        </fieldset>
      )}
    </Group>
  );
}
