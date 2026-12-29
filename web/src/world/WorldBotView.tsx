import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BotFace,
  COLOR_HEX,
  COLOR_HEX_LIGHT,
  PORTRAIT_SCALE,
  useDocumentTheme,
  type ActivityState,
  type FaceClock,
  type FaceSpec,
} from '@/faces';
import { residentBuild } from './resident-build';
import { BEHAVIOUR, bubbleText } from './behaviour';
import { Bubble } from './Bubble';
import type { Sky } from './daylight';
import { type RoomClockTime, type Scene } from './scene';
import { type Look } from './sim';
import { Button } from '@/components/ui/button';

export type WorldBot = {
  id: string;
  name: string;
  face: FaceSpec;
  activity: { state: ActivityState; label: string; chatId: string | null };
  with?: string | null;
};

export type WorldProps = {
  backdrop?: ReactNode;
  bots: readonly WorldBot[];
  scene: Scene;
  onOpen: (bot: WorldBot) => void;
  onWarm?: (bot: WorldBot) => void;
  still?: boolean;
  sky?: Sky;
  clockTime?: RoomClockTime;
  lightsOverride?: boolean | null;
  onToggleLights?: () => void;
  clock?: FaceClock;
  now?: () => number;
  className?: string;
};

export type Facing = { flip: boolean; look: Look; rise?: number; napping: boolean };

const GAZE: Record<Look, { x: number; y: number }> = {
  travel: { x: 0.9, y: 0.05 },
  side: { x: 0.6, y: 0 },
  viewer: { x: -1, y: -0.1 },
  work: { x: -0.85, y: 0.35 },
  up: { x: 0.55, y: -0.9 },
  down: { x: 0.35, y: 0.85 },
};

function residentPose(facing: Facing, state: ActivityState, standing: number) {
  const asleep = facing.napping || state === 'dreaming';
  return { rise: asleep ? 0.06 : (facing.rise ?? standing), awake: !asleep && state !== 'offline' };
}

export type Parts = {
  rise?: number;
  bot?: HTMLButtonElement | null;
  body?: HTMLSpanElement | null;
  shadow?: HTMLSpanElement | null;
  laptop?: HTMLDivElement | null;
  prop?: HTMLSpanElement | null;
  status?: HTMLSpanElement | null;
  bubble?: HTMLElement | null;
  tail?: HTMLElement | null;
  setFacing?: (facing: Facing) => void;
};

export function WorldBotView({
  bot,
  botById,
  size,
  still,
  register,
  onOpen,
  onWarm,
}: {
  bot: WorldBot;
  botById: ReadonlyMap<string, WorldBot>;
  size: number;
  still?: boolean;
  register: (id: string, parts: Partial<Parts>) => void;
  onOpen: (bot: WorldBot) => void;
  onWarm?: (bot: WorldBot) => void;
}) {
  const [facing, setFacing] = useState<Facing>({
    flip: false,
    look: 'side',
    napping: false,
  });
  const build = useMemo(() => residentBuild(bot.id), [bot.id]);
  const { rise, awake } = residentPose(facing, bot.activity.state, build.rise);
  const room = useMemo(() => ({ rise, width: build.width }), [rise, build.width]);
  const palette = useDocumentTheme() === 'light' ? COLOR_HEX_LIGHT : COLOR_HEX;
  const touched = useRef<string | null>(null);
  const [watching, setWatching] = useState(false);
  const engaged = watching && awake;
  const behaviour = BEHAVIOUR[bot.activity.state];
  const label = `${bot.name}, ${bot.activity.label || 'Free'}`;
  const talking = !!bot.with && bot.activity.state === 'working';

  useLayoutEffect(
    () => register(bot.id, { setFacing, rise: build.rise }),
    [bot.id, build.rise, register],
  );
  const refs = useMemo(
    () => ({
      bot: (el: HTMLButtonElement | null) => register(bot.id, { bot: el }),
      shadow: (el: HTMLSpanElement | null) => register(bot.id, { shadow: el }),
      body: (el: HTMLSpanElement | null) => register(bot.id, { body: el }),
      laptop: (el: HTMLDivElement | null) => register(bot.id, { laptop: el }),
      prop: (el: HTMLSpanElement | null) => register(bot.id, { prop: el }),
      status: (el: HTMLSpanElement | null) => register(bot.id, { status: el }),
      bubble: (el: HTMLElement | null) => register(bot.id, { bubble: el }),
      tail: (el: HTMLElement | null) => register(bot.id, { tail: el }),
    }),
    [bot.id, register],
  );

  return (
    <>
      <Button
        ref={refs.bot}
        variant="bare"
        className={`wb${behaviour.dim ? ' is-dim' : ''}`}
        data-world-bot={bot.id}
        data-state={bot.activity.state}
        aria-label={label}
        data-look={facing.look}
        style={
          {
            width: size,
            height: size,
            '--beat': `${build.beat}ms`,
            '--coat': palette[bot.face.color],
            '--breadth': `${build.width * 100}%`,
            '--rise': `${rise * 100}%`,
          } as React.CSSProperties
        }
        onPointerEnter={() => {
          setWatching(true);
          onWarm?.(bot);
        }}
        onPointerLeave={() => setWatching(false)}
        onFocus={() => {
          setWatching(true);
          onWarm?.(bot);
        }}
        onBlur={() => setWatching(false)}
        onPointerDown={(event) => {
          touched.current = null;
          let target = bot;
          if (event.pointerType === 'touch' && event.isPrimary) {
            const button = event.currentTarget;
            const hit = button.ownerDocument
              .elementFromPoint(event.clientX, event.clientY)
              ?.closest<HTMLButtonElement>('button[data-world-bot]');
            if (hit && hit !== button && hit.parentElement === button.parentElement) {
              touched.current = hit.dataset.worldBot ?? null;
              const matched = touched.current ? botById.get(touched.current) : undefined;
              if (matched) target = matched;
            }
          }
          onWarm?.(target);
        }}
        onPointerCancel={() => {
          touched.current = null;
        }}
        onClick={(event) => {
          const id = event.detail === 0 ? bot.id : (touched.current ?? bot.id);
          touched.current = null;
          const current = botById.get(id);
          if (current) onOpen(current);
        }}
      >
        <span className="wb-shadow" ref={refs.shadow} />
        <span className="wb-body" ref={refs.body}>
          <span className="wb-feet" aria-hidden="true" />
          <span className="wb-arms" aria-hidden="true">
            <span className="wb-hand wb-hand-left" />
            <span className="wb-hand wb-hand-right" />
          </span>
          <span className={`wb-face${facing.flip ? ' is-flipped' : ''}`}>
            <BotFace
              face={bot.face}
              room={room}
              state={facing.napping ? 'dreaming' : bot.activity.state}
              size={size * PORTRAIT_SCALE}
              gaze={GAZE[engaged ? 'viewer' : facing.look]}
              paused={still ?? false}
            />
          </span>
        </span>
        <span className="wb-prop" data-prop="" aria-hidden="true" ref={refs.prop}>
          <span className="wb-book">
            <svg viewBox="0 0 46 28" width="100%" height="100%">
              <path
                d="M 2 9 Q 12 4 23 9 Q 34 4 44 9 L 42 25 Q 32 21 23 25 Q 14 21 4 25 Z"
                fill="var(--w-cover)"
              />
              <path
                d="M 4 7 Q 13 3 23 8 L 23 22 Q 13 18 5 22 Z"
                fill="var(--w-page)"
                stroke="var(--w-spine)"
                strokeWidth="0.9"
              />
              <path
                d="M 42 7 Q 33 3 23 8 L 23 22 Q 33 18 41 22 Z"
                fill="var(--w-page)"
                stroke="var(--w-spine)"
                strokeWidth="0.9"
              />
              <line
                x1="9"
                y1="11"
                x2="19"
                y2="12.5"
                stroke="var(--w-spine)"
                strokeWidth="1.2"
                strokeLinecap="round"
              />
              <line
                x1="9"
                y1="15"
                x2="18"
                y2="16.2"
                stroke="var(--w-spine)"
                strokeWidth="1.2"
                strokeLinecap="round"
              />
              <line
                x1="27"
                y1="12.5"
                x2="37"
                y2="11"
                stroke="var(--w-spine)"
                strokeWidth="1.2"
                strokeLinecap="round"
              />
              <line
                x1="28"
                y1="16.2"
                x2="36"
                y2="15"
                stroke="var(--w-spine)"
                strokeWidth="1.2"
                strokeLinecap="round"
              />
              <path d="M 22 8 H 24.4 V 25 L 23.2 23.2 L 22 25 Z" fill="var(--w-bookmark)" />
            </svg>
          </span>
          <span className="wb-cup">
            <svg viewBox="0 0 24 26" width="100%" height="100%">
              <path
                className="wb-cup-steam"
                d="M 9 7 Q 7 4 10 1 M 14 6 Q 16 3 13 0.5"
                fill="none"
                stroke="var(--w-cup-steam)"
                strokeWidth="1.3"
                strokeLinecap="round"
              />
              <path d="M 3 10 H 17 L 15.5 23 Q 10 25.5 4.5 23 Z" fill="var(--w-cup)" />
              <path
                d="M 16.5 13 C 22 13 22 20 16 20"
                fill="none"
                stroke="var(--w-cup)"
                strokeWidth="2.2"
              />
              <ellipse cx="10" cy="10" rx="7" ry="1.8" fill="var(--w-cup-coffee)" />
            </svg>
          </span>
          <span className="wb-murmur">
            <span />
            <span />
            <span />
          </span>
        </span>
        <span className="wb-tag" aria-hidden="true">
          <span className="wb-tag-name">{bot.name}</span>{' '}
          <span className="wb-tag-status" ref={refs.status}>
            {bot.activity.label || 'Free'}
          </span>
        </span>
      </Button>
      {behaviour.laptop && (
        <div className="wl" hidden aria-hidden="true" ref={refs.laptop}>
          <span className="wl-lid">
            <span className="wl-emblem" />
          </span>
          <span className="wl-base" />
        </div>
      )}
      <Bubble
        kind={talking ? 'chat' : behaviour.bubble}
        text={bubbleText(bot.activity.state, bot.activity.label)}
        name={bot.name}
        onOpen={() => onOpen(bot)}
        bubbleRef={refs.bubble}
        tailRef={refs.tail}
      />
    </>
  );
}

export function useNeedsYouAnnouncement(bots: readonly WorldBot[]): string {
  const previous = useRef<Map<string, ActivityState> | null>(null);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const before = previous.current;
    const fresh = before
      ? bots.filter((b) => b.activity.state === 'needs-you' && before.get(b.id) !== 'needs-you')
      : [];
    previous.current = new Map(bots.map((b) => [b.id, b.activity.state]));
    if (fresh.length) setMessage(fresh.map((b) => `${b.name}: ${b.activity.label}`).join('. '));
  }, [bots]);
  return message;
}
