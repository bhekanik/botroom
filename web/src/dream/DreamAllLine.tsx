import { useEffect, useState } from 'react';
import { Moon, X } from 'lucide-react';
import {
  markSeen,
  runActive,
  runBrief,
  runHeadline,
  runProgress,
  seenRun,
  setSummaryOpen,
  summaryUntil,
  useDreamAll,
} from './dream-all';

export function DreamAllLine() {
  const { run, busy, stop, problem } = useDreamAll();
  const [seen, setSeen] = useState(seenRun);
  const until = run ? summaryUntil(run) : null;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (until === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expire = () => {
      const left = until - Date.now();
      if (left > 0) timer = setTimeout(expire, Math.min(left, 2 ** 31 - 1));
      else setTick((t) => t + 1);
    };
    if (until > Date.now()) expire();
    return () => clearTimeout(timer);
  }, [until]);
  if (!run) return null;
  const row =
    'mx-3 mb-1 flex h-9 items-center gap-2.5 rounded-[10px] px-2.5 text-sm text-muted-foreground';
  if (runActive(run)) {
    const { current, total } = runProgress(run);
    return (
      <>
        <div className={row} role="status" aria-label="Dreaming all bots">
          <Moon aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
          <span className="tabular min-w-0 flex-1 truncate">
            Dreaming {current} of {total}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => void stop()}
            className="h-7 shrink-0 rounded-[6px] px-2 text-sm text-foreground transition-colors duration-[120ms] hover:bg-sidebar-accent disabled:opacity-50"
          >
            {busy ? 'Stopping…' : 'Stop'}
          </button>
        </div>
        {problem && (
          <p role="alert" className="mx-3 mb-1 px-2.5 text-xs text-destructive">
            {problem}
          </p>
        )}
      </>
    );
  }
  if (seen === run.id || (until !== null && Date.now() >= until)) return null;
  const dismiss = () => {
    markSeen(run.id);
    setSeen(run.id);
  };
  return (
    <div className={row}>
      <Moon aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
      <button
        type="button"
        onClick={() => setSummaryOpen(true)}
        className="min-w-0 flex-1 truncate text-left transition-colors duration-[120ms] hover:text-foreground"
        title={runHeadline(run)}
      >
        {runBrief(run)}
      </button>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss dream summary"
        className="flex size-7 shrink-0 items-center justify-center rounded-[6px] transition-colors duration-[120ms] hover:bg-sidebar-accent hover:text-foreground"
      >
        <X aria-hidden className="size-3.5" strokeWidth={1.75} />
      </button>
    </div>
  );
}
