import '../src/lib/zod-config';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import type { ActivityState } from '../src/faces/activity';
import { BotFace } from '../src/faces/BotFace';
import { BODIES, COLORS, seededFaces, type FaceSpec } from '../src/faces/face-spec';
import '../src/index.css';
import { BandLight } from '@/chat/BandLight';

const params = new URLSearchParams(location.search);
const mode = params.get('mode') ?? 'run';
const dark = params.get('theme') === 'dark';
const controls = params.get('controls') !== '0';
document.documentElement.classList.toggle('dark', dark);
document.documentElement.classList.toggle('reduce-motion', params.get('reduce') === '1');
document.body.className = 'bg-background text-foreground';

const BUTLER: FaceSpec = { v: 1, body: 'squircle', color: 'red', eyes: 'pill', eyeScale: 1 };

type Stage = { state: ActivityState; words: string; seconds: number };
const STAGES: Stage[] = [
  { state: 'thinking', words: 'Thinking', seconds: 8 },
  { state: 'working', words: 'Reading the six listings', seconds: 5 },
  { state: 'working', words: 'Filling the form', seconds: 5 },
  { state: 'working', words: 'Comparing the prices', seconds: 5 },
  { state: 'writing', words: 'Writing a reply', seconds: 6 },
  { state: 'waiting', words: 'Waiting for your decision', seconds: 5 },
];
const PERFORMING: ActivityState[] = ['thinking', 'working', 'writing'];

function elapsed(s: number) {
  if (s < 10) return '';
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

function Line({
  face,
  state,
  words,
  run,
  seconds,
}: {
  face: FaceSpec;
  state: ActivityState;
  words: string;
  run: number;
  seconds: number;
}) {
  const performing = PERFORMING.includes(state);
  const faceMoves = performing && params.get('perform') !== '0';
  const bandOn = performing && params.get('band') !== '0';
  const reduced = document.documentElement.classList.contains('reduce-motion');
  const time = reduced && seconds < 10 && seconds >= 1 ? `${seconds}s` : elapsed(seconds);
  return (
    <div className="mx-auto flex h-10 w-full max-w-[720px] items-center gap-2.5 px-4">
      <span className="animate-face-in inline-flex size-7 shrink-0">
        <BotFace
          face={face}
          state={state}
          size={28}
          label={`ButlerBot, ${words}`}
          {...{ perform: { seed: `comp:${run}`, words, active: faceMoves } }}
        />
      </span>
      <span role="status" className="min-w-0 truncate text-sm text-muted-foreground">
        <span
          key={words}
          data-band={bandOn ? 'running' : undefined}
          className={`animate-fade-in ${bandOn ? 'status-band' : ''}`}
        >
          {words}
          {bandOn && <BandLight words={words} />}
        </span>
      </span>
      {time && (
        <span aria-hidden className="tabular shrink-0 text-xs text-muted-foreground">
          {time}
        </span>
      )}
    </div>
  );
}

function useRun() {
  const held = params.get('stage');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (held !== null) return;
    const timer = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [held]);
  const total = STAGES.reduce((a, s) => a + s.seconds, 0);
  const run = Math.floor(tick / total);
  let t = tick % total;
  if (held !== null)
    return { stage: STAGES[Math.min(Number(held), STAGES.length - 1)]!, run: 0, seconds: 12 };
  let i = 0;
  while (t >= STAGES[i]!.seconds) {
    t -= STAGES[i]!.seconds;
    i += 1;
  }
  const seconds = STAGES.slice(0, i).reduce((a, s) => a + s.seconds, 0) + t + 1;
  return { stage: STAGES[i]!, run, seconds };
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-[100dvh] w-full max-w-[720px] flex-col justify-end px-0">
      <div className="space-y-3 px-4 pb-2">
        <div className="flex justify-end pt-3">
          <div className="max-w-[80%] rounded-[18px] bg-card px-4 py-2.5 text-body">
            Compare the six listings I have open in my browser, side by side in a sheet.
          </div>
        </div>
        <div className="flex gap-3 pt-3">
          <span className="inline-flex w-5 shrink-0 pt-0.5">
            <BotFace face={BUTLER} state="idle" size={20} paused label="ButlerBot" />
          </span>
          <div className="min-w-0 flex-1 text-body">
            I’ll read each of the six listings in my own browser and put them side by side in one
            sheet.
          </div>
        </div>
      </div>
      {children}
      <div className="px-4 pb-4">
        <div className="h-12 rounded-[14px] border bg-card px-4 py-3 text-sm text-muted-foreground">
          Message ButlerBot
        </div>
      </div>
    </div>
  );
}

function Run() {
  const { stage, run, seconds } = useRun();
  return (
    <Frame>
      <Line face={BUTLER} state={stage.state} words={stage.words} run={run} seconds={seconds} />
    </Frame>
  );
}

function Bodies() {
  const [state, setState] = useState<ActivityState>('working');
  return (
    <div className="mx-auto max-w-[900px] p-6">
      <div className="mb-4 flex gap-2 text-sm">
        {(['thinking', 'working', 'writing', 'waiting'] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setState(s)}
            className={`rounded-md border px-3 py-1 ${state === s ? 'bg-accent' : ''}`}
          >
            {s}
          </button>
        ))}
      </div>
      <div className="grid gap-1 sm:grid-cols-2">
        {BODIES.map((body, i) => (
          <div key={body} className="flex items-center rounded-lg border">
            <Line
              face={{
                v: 1,
                body,
                color: COLORS[(i * 3 + 4) % COLORS.length]!,
                eyes: 'pill',
                eyeScale: 1,
              }}
              state={state}
              words={`${body}: ${state === 'waiting' ? 'Waiting for your decision' : 'Reading the six listings'}`}
              run={i}
              seconds={12}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function Cost() {
  const sidebar = seededFaces(Array.from({ length: 20 }, (_, i) => `bot-${i}`));
  return (
    <div className="mx-auto flex max-w-[900px] gap-6 p-6">
      <ul className="w-56 shrink-0 space-y-1" aria-label="Sidebar">
        {[...sidebar].map(([id, face], i) => (
          <li key={id} className="flex h-8 items-center gap-2 text-sm">
            <BotFace face={face} state="idle" size={20} label={`Bot ${i + 1}`} />
            Bot {i + 1}
          </li>
        ))}
      </ul>
      <div className="flex-1">
        <Line
          face={BUTLER}
          state={params.get('line') === 'idle' ? 'idle' : 'working'}
          words="Reading the six listings"
          run={1}
          seconds={12}
        />
      </div>
    </div>
  );
}

function Controls() {
  if (!controls) return null;
  const link = (q: Record<string, string>) =>
    `?${new URLSearchParams({ ...Object.fromEntries(params), ...q }).toString()}`;
  return (
    <nav
      className="fixed left-3 top-3 z-10 flex flex-wrap gap-2 rounded-lg border bg-card/90 p-2 text-xs shadow-sm"
      aria-label="Comp controls"
    >
      {['run', 'bodies', 'cost'].map((m) => (
        <a
          key={m}
          className={`rounded px-2 py-1 ${mode === m ? 'bg-accent' : ''}`}
          href={link({ mode: m })}
        >
          {m}
        </a>
      ))}
      <a className="rounded px-2 py-1" href={link({ theme: dark ? 'light' : 'dark' })}>
        {dark ? 'light' : 'dark'}
      </a>
      <a
        className="rounded px-2 py-1"
        href={link({ reduce: params.get('reduce') === '1' ? '0' : '1' })}
      >
        {params.get('reduce') === '1' ? 'motion on' : 'reduce motion'}
      </a>
    </nav>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Controls />
    {mode === 'bodies' ? <Bodies /> : mode === 'cost' ? <Cost /> : <Run />}
  </StrictMode>,
);
