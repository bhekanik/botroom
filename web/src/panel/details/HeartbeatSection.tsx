import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Moon, Pause, Play, Plus, RefreshCw, X } from 'lucide-react';
import {
  ApiError,
  age,
  describeQuietWindow,
  errorMessage,
  pauseBotHeartbeat,
  readBotHeartbeat,
  runBotHeartbeatNow,
  setBotHeartbeatQuietHours,
  shortTime,
  undoPreference,
  type ActiveWatchView,
  type Bot,
  type BotHeartbeatView,
  type QuietWindow,
  type UpcomingWakeView,
} from '@/data';
import { Disclosure, Group, InlineError, Row, quietButton, useBusyAction } from '@/forms';
import { useWorkspace } from '@/workspace-context';
import { lastWorkspaceChange } from '@/transcript';
import { UpcomingWakesList } from './UpcomingWakesList';

function stateLabel(state: BotHeartbeatView['state']): string {
  if (state === 'active') return 'Daily plan';
  if (state === 'paused') return 'Paused';
  if (state === 'auto_paused') return 'Auto-paused';
  return 'Event-only';
}

function windowKey(win: QuietWindow): string {
  return win.kind === 'daily'
    ? `daily-${win.start}-${win.end}-${win.label ?? ''}`
    : `weekly-${win.startDay}-${win.start}-${win.endDay}-${win.end}-${win.label ?? ''}`;
}

function sameWindows(actual: QuietWindow[], expected: QuietWindow[]) {
  return (
    Array.isArray(actual) &&
    actual.length === expected.length &&
    expected.every((win, i) => windowKey(win) === windowKey(actual[i]!))
  );
}

function isPaused(heartbeat: BotHeartbeatView) {
  return (
    heartbeat.pausedByOwner || heartbeat.state === 'paused' || heartbeat.state === 'auto_paused'
  );
}

function heartbeatHelp(heartbeat: BotHeartbeatView, timezone: string | null): string {
  let statusLine: string;
  if (heartbeat.state === 'dormant') {
    statusLine =
      heartbeat.reason || 'Event-only: wakes for your messages, timers, and event watches';
  } else if (heartbeat.state === 'paused' || heartbeat.state === 'auto_paused') {
    statusLine = heartbeat.reason || 'Daily planning is paused';
  } else {
    statusLine = [`Daily at ${heartbeat.morningTime ?? '08:00'}`, heartbeat.reason]
      .filter(Boolean)
      .join(' · ');
  }
  const nextLine = heartbeat.nextBeatAt
    ? `Next plan ${shortTime(heartbeat.nextBeatAt, timezone)}`
    : null;
  const lastAge = age(heartbeat.lastBeatAt);
  const lastLine = heartbeat.lastBeatAt
    ? `Last plan ${lastAge === 'now' ? 'just now' : `${lastAge} ago`}${heartbeat.lastOutcome ? ` (${heartbeat.lastOutcome.replace('_', ' ')})` : ''}`
    : 'No daily plans yet';
  return [statusLine, nextLine, lastLine].filter(Boolean).join(' · ');
}

const quietAction = `${quietButton} max-md:h-11 pointer-coarse:h-11`;

function revealWarning(node: HTMLElement | null) {
  if (!node) return;
  node.focus({ preventScroll: true });
  node.scrollIntoView({ block: 'nearest' });
}

function BotQuietWindows({
  windows,
  busy,
  onSave,
}: {
  windows: QuietWindow[];
  busy: boolean;
  onSave: (windows: QuietWindow[]) => Promise<boolean>;
}) {
  const [adding, setAdding] = useState(false);
  const [quietStart, setQuietStart] = useState('22:00');
  const [quietEnd, setQuietEnd] = useState('07:00');
  const [quietLabel, setQuietLabel] = useState('');
  const { problem: warning, run } = useBusyAction();
  const save = (next: QuietWindow[]) => run(() => onSave(next));
  const occurrences = new Map<string, number>();

  const addDaily = async () => {
    const next: QuietWindow = {
      kind: 'daily',
      start: quietStart,
      end: quietEnd,
      label: quietLabel.trim() || undefined,
    };
    const exists = windows.some((win) => windowKey(win) === windowKey(next));
    if (!(await save(exists ? windows : [...windows, next]))) return;
    setAdding(false);
    setQuietLabel('');
  };

  return (
    <>
      <Row
        label={
          <span className="inline-flex items-center gap-1.5">
            <Moon aria-hidden className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
            <span>Extra quiet windows</span>
          </span>
        }
        help={windows.length === 0 && 'Scheduled checks wait until workspace quiet hours end.'}
      >
        <button
          type="button"
          disabled={busy}
          onClick={() => setAdding((v) => !v)}
          className={quietAction}
        >
          <Plus aria-hidden className="mr-1 inline size-3" strokeWidth={1.75} />
          Add
        </button>
      </Row>

      {windows.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-4 pb-2">
          {windows.map((win, index) => {
            const key = windowKey(win);
            const count = (occurrences.get(key) ?? 0) + 1;
            occurrences.set(key, count);
            return (
              <span
                key={JSON.stringify([key, count])}
                className="inline-flex max-w-full items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-foreground"
              >
                <span className="min-w-0 wrap-anywhere">{describeQuietWindow(win)}</span>
                <button
                  type="button"
                  aria-label={`Remove ${describeQuietWindow(win)}`}
                  disabled={busy}
                  onClick={() => void save(windows.filter((_, i) => i !== index))}
                  className="inline-flex shrink-0 items-center justify-center rounded-full p-0.5 hover:bg-accent hover:text-foreground max-md:size-11 pointer-coarse:size-11"
                >
                  <X className="size-3" strokeWidth={1.75} />
                </button>
              </span>
            );
          })}
        </div>
      )}

      {warning && (
        <p
          ref={revealWarning}
          role="alert"
          tabIndex={-1}
          className="scroll-my-4 px-4 py-2 text-sm text-destructive"
        >
          {warning}
        </p>
      )}

      {adding && (
        <fieldset
          disabled={busy}
          className="min-w-0 flex flex-wrap items-end gap-2 border-t border-border/50 px-4 py-2.5 text-xs max-md:[&_input]:h-11 pointer-coarse:[&_input]:h-11 max-md:[&_input]:text-[16px] pointer-coarse:[&_input]:text-[16px]"
        >
          <label className="flex min-w-0 basis-full flex-col gap-1">
            <span className="text-[11px] text-muted-foreground">Label</span>
            <input
              type="text"
              value={quietLabel}
              onChange={(e) => setQuietLabel(e.target.value)}
              className="h-7 w-full rounded-[8px] border border-border bg-background px-2 text-xs"
            />
          </label>
          <label className="flex grow flex-col gap-1">
            <span className="text-[11px] text-muted-foreground">Start</span>
            <input
              type="time"
              value={quietStart}
              onChange={(e) => setQuietStart(e.target.value)}
              className="h-7 rounded-[8px] border border-border bg-background px-2 text-xs"
            />
          </label>
          <label className="flex grow flex-col gap-1">
            <span className="text-[11px] text-muted-foreground">End</span>
            <input
              type="time"
              value={quietEnd}
              onChange={(e) => setQuietEnd(e.target.value)}
              className="h-7 rounded-[8px] border border-border bg-background px-2 text-xs"
            />
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={() => void addDaily()}
            className={quietAction}
          >
            Save
          </button>
        </fieldset>
      )}
    </>
  );
}

export function HeartbeatSection({ bot, mine }: { bot: Bot; mine: boolean }) {
  return mine ? <OwnerHeartbeat key={bot.id} bot={bot} /> : null;
}

function useHeartbeatStatus(botId: string) {
  const { state } = useWorkspace();
  const request = useRef(0);
  const [failed, setFailed] = useState<'read' | 'save' | null>(null);
  const [loading, setLoading] = useState(true);
  const [heartbeat, setHeartbeat] = useState<BotHeartbeatView | null>(null);
  const [upcomingWakes, setUpcomingWakes] = useState<UpcomingWakeView[]>([]);
  const [activeWatches, setActiveWatches] = useState<ActiveWatchView[]>([]);

  const load = useCallback(
    async (source: 'read' | 'save' = 'read') => {
      const id = ++request.current;
      setLoading(true);
      try {
        const next = await readBotHeartbeat(botId);
        if (id !== request.current) return;
        if (next?.heartbeat?.botId !== botId || !Array.isArray(next.heartbeat.quietWindows)) {
          setFailed(source);
          return;
        }
        setHeartbeat(next.heartbeat);
        setUpcomingWakes(Array.isArray(next.upcomingWakes) ? next.upcomingWakes : []);
        setActiveWatches(Array.isArray(next.activeWatches) ? next.activeWatches : []);
        setFailed(null);
        return next.heartbeat;
      } catch {
        if (id === request.current) setFailed(source);
      } finally {
        if (id === request.current) setLoading(false);
      }
    },
    [botId],
  );

  useEffect(() => {
    void load();
    return () => {
      request.current++;
    };
  }, [load, state.activityCursor]);

  const applyChange = (next: BotHeartbeatView) => {
    request.current++;
    setLoading(false);
    setFailed(null);
    setHeartbeat(next);
  };

  return { heartbeat, upcomingWakes, activeWatches, failed, loading, load, applyChange };
}

function statusWarning({
  heartbeat,
  failed,
  loading,
  load,
}: ReturnType<typeof useHeartbeatStatus>) {
  if (!failed) return null;
  return (
    <Row
      label={
        <span role="alert">
          {heartbeat
            ? 'Couldn’t update heartbeat status. Showing the last status.'
            : 'Couldn’t load heartbeat status.'}
        </span>
      }
    >
      <button
        type="button"
        ref={failed === 'save' && !loading ? revealWarning : undefined}
        className={`${quietAction} scroll-my-12`}
        disabled={loading}
        onClick={() => void load(failed)}
      >
        Try again
      </button>
    </Row>
  );
}

async function saveQuietWindows(
  heartbeat: BotHeartbeatView,
  windows: QuietWindow[],
  { load, applyChange }: ReturnType<typeof useHeartbeatStatus>,
) {
  if (sameWindows(heartbeat.quietWindows, windows)) return true;
  try {
    const updated = await setBotHeartbeatQuietHours(
      heartbeat.botId,
      windows,
      heartbeat.quietWindows,
    );
    if (
      updated?.heartbeat?.botId !== heartbeat.botId ||
      !sameWindows(updated.heartbeat.quietWindows, windows)
    ) {
      throw new Error('Couldn’t confirm your change. Check the saved hours before trying again.');
    }
    applyChange(updated.heartbeat);
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.outcome === 'not_accepted' && error.status !== 409)
      throw error;
    const saved = await load('save');
    if (!saved) return false;
    if (sameWindows(saved.quietWindows, windows)) return true;
    throw error;
  }
}

function OwnerHeartbeat({ bot }: { bot: Bot }) {
  const { state } = useWorkspace();
  const status = useHeartbeatStatus(bot.id);
  const { heartbeat, upcomingWakes, activeWatches, failed, load, applyChange } = status;
  const [busy, setBusy] = useState<'pause' | 'run' | 'quiet' | 'undo' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const failure = statusWarning(status);

  if (!heartbeat) {
    return (
      <Group title="Daily plan & wakes">
        {failure || <Row label={<span role="status">Loading daily plan status…</span>} />}
      </Group>
    );
  }

  const locked = busy !== null || failed !== null;
  const rhythm = lastWorkspaceChange(state.preferenceAudit, `heartbeat:${bot.id}`);
  const undoable = rhythm !== null && rhythm.id === heartbeat.siblingChangeId;
  const paused = isPaused(heartbeat);

  const togglePause = async () => {
    setBusy('pause');
    setError(null);
    try {
      const updated = await pauseBotHeartbeat(bot.id, !paused);
      applyChange(updated.heartbeat);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const runNow = async () => {
    setBusy('run');
    setError(null);
    try {
      const result = await runBotHeartbeatNow(bot.id);
      if (!result.ran && result.reason) setError(result.reason);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const undoRhythm = async (id: number) => {
    setBusy('undo');
    setError(null);
    try {
      await undoPreference({ botId: bot.id, id, expectedRevision: id });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const saveBotQuiet = async (windows: QuietWindow[]) => {
    setBusy('quiet');
    setError(null);
    try {
      return await saveQuietWindows(heartbeat, windows, status);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Group title="Daily plan & wakes">
      {failure}
      <Row
        className="flex-wrap [&>span]:max-w-full [&>span:first-child]:basis-48"
        label={
          <span className="inline-flex items-center gap-1.5">
            <Activity aria-hidden className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
            <span>{stateLabel(heartbeat.state)}</span>
          </span>
        }
        help={heartbeatHelp(heartbeat, state.settings.timezone)}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={locked}
            onClick={() => void togglePause()}
            className={quietAction}
          >
            {paused ? (
              <>
                <Play aria-hidden className="mr-1 inline size-3" strokeWidth={1.75} />
                Resume
              </>
            ) : (
              <>
                <Pause aria-hidden className="mr-1 inline size-3" strokeWidth={1.75} />
                Pause
              </>
            )}
          </button>
          <button
            type="button"
            disabled={locked}
            onClick={() => void runNow()}
            className={quietAction}
          >
            <RefreshCw
              aria-hidden
              className={`mr-1 inline size-3 ${busy === 'run' ? 'animate-spin' : ''}`}
              strokeWidth={1.75}
            />
            Plan now
          </button>
        </div>
      </Row>

      <UpcomingWakesList
        wakes={upcomingWakes}
        watches={activeWatches}
        timezone={state.settings.timezone}
      />

      {undoable && (
        <Row
          label="Another bot changed this schedule"
          help={shortTime(rhythm.created ?? 0, state.settings.timezone)}
        >
          <button
            type="button"
            disabled={locked}
            onClick={() => void undoRhythm(rhythm.id)}
            className={quietButton}
          >
            Undo
          </button>
        </Row>
      )}

      {heartbeat.lastSummary && <Row label="Last result" help={heartbeat.lastSummary} />}

      {heartbeat.agenda && (
        <div className="px-4 py-2">
          <Disclosure summary="Standing focus">
            <pre className="mt-2 whitespace-pre-wrap break-words rounded-[8px] bg-muted/40 p-2.5 text-xs text-muted-foreground">
              {heartbeat.agenda}
            </pre>
          </Disclosure>
        </div>
      )}

      <BotQuietWindows windows={heartbeat.quietWindows} busy={locked} onSave={saveBotQuiet} />

      {heartbeat.botQuietWindows && heartbeat.botQuietWindows.length > 0 && (
        <Row
          label="Bot-set quiet windows"
          help={heartbeat.botQuietWindows.map(describeQuietWindow).join(' · ')}
        />
      )}

      <InlineError message={error} className="px-4 py-2" />
    </Group>
  );
}
