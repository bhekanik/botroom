import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { ACTIVITY_STATES, type ActivityState } from '../src/faces/activity';
import { BotFace } from '../src/faces/BotFace';
import { BODY_SHAPES } from '../src/faces/engine/bodies';
import { BotFaceEngine, type BotFaceEngineHandle } from '../src/faces/engine/BotFaceEngine';
import {
  BODIES,
  COLORS,
  COLOR_HEX,
  EYE_COLOR,
  EYE_STYLES,
  seededFaces,
  type ColorId,
  type FaceSpec,
} from '../src/faces/face-spec';
import { MorphCompare } from './morph-compare';
import './faces-gallery.css';

const params = new URLSearchParams(location.search);
const only = params.get('only');
const SIZES = [20, 32, 96] as const;
const SAMPLE_COLORS: ColorId[] = ['ivory', 'tangerine', 'green', 'sky', 'violet', 'magenta'];

const face = (overrides: Partial<FaceSpec>): FaceSpec => ({
  v: 1,
  body: 'blob',
  color: 'sky',
  eyes: 'pill',
  eyeScale: 1,
  ...overrides,
});

function Section({
  id,
  title,
  note,
  children,
}: {
  id: string;
  title: string;
  note?: string;
  children: React.ReactNode;
}) {
  if (only && only !== id) return null;
  return (
    <section id={id} className="section">
      <h2>{title}</h2>
      {note && <p className="note">{note}</p>}
      {children}
    </section>
  );
}

function StatesGrid() {
  const colorFor = (i: number) => COLORS[(i * 3 + 4) % COLORS.length]!;
  return (
    <table className="grid">
      <thead>
        <tr>
          <th />
          {EYE_STYLES.map((style) => (
            <th key={style} colSpan={SIZES.length}>
              {style}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {ACTIVITY_STATES.map((state, i) => (
          <tr key={state}>
            <th className="row-label">{state}</th>
            {EYE_STYLES.map((style) =>
              SIZES.map((size) => (
                <td key={`${style}-${size}`}>
                  <BotFace
                    face={face({
                      eyes: style,
                      color: colorFor(i),
                      body: BODIES[i % BODIES.length]!,
                    })}
                    state={state}
                    size={size}
                    label={`${state}, ${style}`}
                  />
                </td>
              )),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function BodiesGrid() {
  return (
    <div className="bodies">
      {BODIES.map((body) => (
        <div key={body} className="body-row">
          <span className="row-label">{body}</span>
          {SAMPLE_COLORS.map((color) => (
            <BotFace
              key={color}
              face={face({ body, color })}
              state="idle"
              size={56}
              label={`${body}, ${color}`}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

const CROWD: { id: string; state: ActivityState }[] = [
  { id: 'bot-1', state: 'idle' },
  { id: 'bot-2', state: 'thinking' },
  { id: 'bot-3', state: 'idle' },
  { id: 'bot-4', state: 'writing' },
  { id: 'bot-5', state: 'working' },
  { id: 'bot-6', state: 'idle' },
  { id: 'bot-7', state: 'waiting' },
  { id: 'bot-8', state: 'needs-you' },
  { id: 'bot-9', state: 'idle' },
  { id: 'bot-10', state: 'dreaming' },
  { id: 'bot-11', state: 'failed' },
  { id: 'bot-12', state: 'idle' },
  { id: 'bot-13', state: 'thinking' },
  { id: 'bot-14', state: 'offline' },
  { id: 'bot-15', state: 'idle' },
  { id: 'bot-16', state: 'working' },
  { id: 'bot-17', state: 'idle' },
  { id: 'bot-18', state: 'writing' },
  { id: 'bot-19', state: 'needs-you' },
  { id: 'bot-20', state: 'idle' },
];
const CROWD_FACES = seededFaces(CROWD.map(({ id }) => id));

function Crowd() {
  return (
    <div className="crowd" data-testid="crowd">
      {CROWD.map(({ id, state }) => (
        <div key={id} className="crowd-row">
          <BotFace face={CROWD_FACES.get(id)!} state={state} size={32} label={`${id}, ${state}`} />
          <span>
            <strong>{id}</strong>
            <em>{state}</em>
          </span>
        </div>
      ))}
    </div>
  );
}

function Sidebar() {
  const size = Number(params.get('size') ?? 32);
  return (
    <div className="sidebar" data-testid="sidebar">
      {CROWD.slice(0, 10).map(({ id, state }) => (
        <div key={id} className="crowd-row">
          <BotFace face={CROWD_FACES.get(id)!} state={state} size={size} label={id} />
        </div>
      ))}
    </div>
  );
}

function Stage() {
  const [state, setState] = useState<ActivityState>('idle');
  const [style, setStyle] = useState<FaceSpec['eyes']>('pill');
  const [greetKey, setGreetKey] = useState(0);
  return (
    <div className="stage">
      <div className="stage-face" data-testid="stage-face">
        <BotFace
          key={greetKey}
          face={face({ color: 'tangerine', eyes: style })}
          state={state}
          size={160}
          greet={greetKey > 0}
          label={`Stage, ${state}`}
        />
      </div>
      <div className="controls">
        {ACTIVITY_STATES.map((s) => (
          <button
            key={s}
            type="button"
            data-state={s}
            aria-pressed={s === state}
            onClick={() => setState(s)}
          >
            {s}
          </button>
        ))}
        <span className="spacer" />
        {EYE_STYLES.map((s) => (
          <button key={s} type="button" aria-pressed={s === style} onClick={() => setStyle(s)}>
            {s}
          </button>
        ))}
        <button type="button" data-action="greet" onClick={() => setGreetKey((k) => k + 1)}>
          greet
        </button>
      </div>
    </div>
  );
}

function TurnDemo() {
  const pinned = params.get('yaw');
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (pinned !== null) return;
    const started = performance.now();
    const timer = setInterval(() => {
      const t = (performance.now() - started) / 6000;
      setTurn(-6 + 26 * Math.sin(t * 2 * Math.PI));
    }, 40);
    return () => clearInterval(timer);
  }, [pinned]);
  const value = pinned !== null ? Number(pinned) - 22 : turn;
  return (
    <div className="turn" data-testid="turn">
      {BODIES.map((body, i) => (
        <BotFaceEngine
          key={body}
          state="idle"
          expression="rest"
          turn={value}
          size={96}
          body={BODY_SHAPES[body]}
          gradient={
            Array(3).fill(COLOR_HEX[SAMPLE_COLORS[i % SAMPLE_COLORS.length]!]) as [
              string,
              string,
              string,
            ]
          }
          eyeColor={EYE_COLOR}
          title={`${body} turning`}
        />
      ))}
    </div>
  );
}

function NameTheState() {
  const spec = face({ body: 'blob', color: 'tangerine' });
  return (
    <div className="name-sheet" data-testid="name-sheet">
      <div className="name-row" data-testid="name-32">
        {ACTIVITY_STATES.map((state) => (
          <BotFace key={state} face={spec} state={state} size={32} />
        ))}
      </div>
      <div className="name-row" data-testid="name-96">
        {ACTIVITY_STATES.map((state) => (
          <figure key={state} className="name-cell">
            <BotFace face={spec} state={state} size={96} label={state} />
            <figcaption>{state}</figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}

function BlinkProbe() {
  const engine = useRef<BotFaceEngineHandle>(null);
  return (
    <div className="stage">
      <div className="stage-face" data-testid="blink-face">
        <BotFaceEngine
          ref={engine}
          state="idle"
          autoExpression={false}
          autoBlink={false}
          size={160}
          body={BODY_SHAPES.blob}
          gradient={[COLOR_HEX.green, COLOR_HEX.green, COLOR_HEX.green]}
          eyeColor={EYE_COLOR}
          title="Blink probe"
        />
      </div>
      <div className="controls">
        <button type="button" data-action="blink" onClick={() => engine.current?.blink()}>
          blink
        </button>
      </div>
    </div>
  );
}

function Gallery() {
  const [theme, setTheme] = useState(params.get('theme') === 'light' ? 'light' : 'dark');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);
  return (
    <main>
      <header className="top">
        <h1>Botroom faces</h1>
        <button
          type="button"
          data-action="theme"
          onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        >
          {theme === 'dark' ? 'Light' : 'Dark'} background
        </button>
      </header>
      <Section
        id="stage"
        title="Stage"
        note="Pick a state to watch its transition; greet replays the mount wink."
      >
        <Stage />
      </Section>
      <Section
        id="name"
        title="Name the state"
        note="Idle, thinking, writing, working, waiting, needs-you, done, failed, offline, dreaming: unlabelled at 32 px, labelled at 96 px."
      >
        <NameTheState />
      </Section>
      <Section
        id="turn"
        title="Turn"
        note="Each body sweeps from -10° to 42° of yaw, the whole gaze range: the silhouette turns as a thick soft form, with the eyes. ?yaw= pins an angle."
      >
        <TurnDemo />
      </Section>
      <Section
        id="blink"
        title="Blink"
        note="Idle with auto-blink and glances off; the button plays one blink."
      >
        <BlinkProbe />
      </Section>
      <Section
        id="states"
        title="Activity states by eye style"
        note="Each row is one state at 20, 32 and 96 px for pill, round and slit eyes."
      >
        <StatesGrid />
      </Section>
      <Section
        id="crowd"
        title="Crowd of 20 at 32 px"
        note="Seeded faces, mixed states, as a sidebar would show them."
      >
        <Crowd />
      </Section>
      <Section
        id="sidebar"
        title="Sidebar column"
        note="Ten faces in a column, for comparison with the reference sidebar."
      >
        <Sidebar />
      </Section>
      <Section id="bodies" title="Bodies and colours" note="All twelve bodies, idle, at 56 px.">
        <BodiesGrid />
      </Section>
      <Section
        id="compare"
        title="Original eyes vs Botroom eyes"
        note="Same body, same colour, same spring cadence; each side cycles through comparable expressions every 1.4 s."
      >
        <MorphCompare />
      </Section>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
);
