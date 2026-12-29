import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { faceClock, usePrefersReducedMotion, type FaceTicket } from '@/faces';
import { bubbleKind, type BubbleKind } from './behaviour';
import {
  layoutBubbles,
  type BubbleBounds,
  type BubbleRequest,
  type Obstacle,
} from './bubble-layout';
import { BUBBLE_Z, isCompact, type Scene, type SceneSize } from './scene';
import {
  createWorld,
  nextWake,
  poses,
  setLights,
  step,
  syncBots,
  type Arrangement,
  type World as Sim,
} from './sim';
import './world.css';
import './residents.css';
import './lounge.css';
import './lighting.css';
import {
  type WorldBot,
  type WorldProps,
  type Parts,
  type Facing,
  useNeedsYouAnnouncement,
  WorldBotView,
} from './WorldBotView';
export { type WorldBot, type WorldProps } from './WorldBotView';

const BUBBLE_PRIORITY: Record<BubbleKind, number> = {
  speech: 0,
  muted: 1,
  chat: 2,
  thought: 3,
  wait: 4,
  sleep: 5,
};

const PASTIME_LABELS: Record<string, string> = {
  read: 'Reading',
  tea: 'Coffee break',
  tv: 'Watching TV',
  chat: 'Chatting',
  nap: 'Napping',
  window: 'Looking out',
  lamp: 'Tending lights',
};

type FrameCaches = {
  controls: BubbleBounds[];
  parts: Map<string, Parts & { bubbleObserver?: ResizeObserver }>;
  facing: Map<string, string>;
  statuses: Map<string, string>;
  sizes: Map<string, { text: string; w: number; h: number }>;
};

function renderWorldFrame(
  world: Sim,
  scene: Scene,
  sz: SceneSize,
  botById: Map<string, WorldBot>,
  t: number,
  caches: FrameCaches,
) {
  step(world, t);
  const all = poses(world, t);
  const base = scene.botSize(sz);
  const requests: BubbleRequest[] = [];
  const heads: Obstacle[] = [];
  let attention = false;
  let unmeasured = false;

  for (const pose of all) {
    const p = caches.parts.get(pose.id);
    if (!p?.bot || !p.body) continue;
    const proj = scene.project(pose.x, pose.d, sz);
    const drawn = base * proj.scale;
    const feet = proj.py - pose.raise * drawn;
    const lift = pose.look === 'work' ? drawn * 0.22 : pose.lift * drawn * 0.55;
    const resting = pose.pastime === 'nap' || pose.state === 'dreaming';
    const seated = pose.seat || pose.pastime === 'tv' || pose.pastime === 'read';
    const standing = p.rise ?? 0.4;
    const rise = resting ? 0.06 : seated ? 0.26 + standing * 0.2 : standing;
    const headTop = feet - drawn * (rise + 0.78) - lift;
    heads.push({
      id: pose.id,
      left: proj.px - drawn * 0.38,
      right: proj.px + drawn * 0.38,
      top: headTop,
      bottom: feet - drawn * 0.12 - lift,
    });

    put(
      p.bot,
      'transform',
      `translate3d(${(proj.px - base / 2).toFixed(1)}px, ${(feet - base).toFixed(1)}px, 0px) scale(${proj.scale.toFixed(3)})`,
    );
    put(p.bot, 'zIndex', String(proj.z));
    const keyLight = scene.lightDirection?.(
      proj.px / sz.w,
      world.arrangement.lamp?.x,
      world.lights.on,
    );
    if (keyLight !== undefined) put(p.bot, '--key-light', String(keyLight));
    if (!('placed' in p.bot.dataset)) p.bot.dataset.placed = '';
    put(
      p.body,
      'transform',
      `translateY(${(-lift / proj.scale).toFixed(1)}px) scale(${pose.sx.toFixed(3)}, ${pose.sy.toFixed(3)})`,
    );
    if (p.shadow) {
      const k = 1 - pose.lift * 0.6;
      put(p.shadow, 'transform', `scale(${k.toFixed(3)})`);
      put(p.shadow, 'opacity', (0.4 + 0.6 * k).toFixed(2));
    }
    if (p.laptop) {
      const seat = pose.seat?.zone === 'work' ? pose.seat.seat : null;
      const show = !!seat && pose.behaviour.laptop && !pose.partner;
      p.laptop.hidden = !show;
      if (show && seat) {
        const box = scene.laptop({ ...proj, py: feet }, drawn, sz, seat);
        put(
          p.laptop,
          'transform',
          `translate3d(${box.left.toFixed(1)}px, ${box.top.toFixed(1)}px, 0px)`,
        );
        put(p.laptop, 'width', `${box.width.toFixed(1)}px`);
        put(p.laptop, 'height', `${box.height.toFixed(1)}px`);
        put(p.laptop, 'zIndex', String(box.z));
      }
    }

    const doing = pose.pastime ?? '';
    if (p.bot.dataset.pastime !== doing) p.bot.dataset.pastime = doing;
    if (p.prop) {
      const kind =
        pose.pastime === 'read' || pose.pastime === 'tea' || pose.pastime === 'chat'
          ? pose.pastime
          : '';
      if (p.prop.dataset.prop !== kind) p.prop.dataset.prop = kind;
      const side = pose.dir < 0 ? 'left' : 'right';
      if (kind && p.prop.dataset.side !== side) p.prop.dataset.side = side;
    }

    const bot = botById.get(pose.id);
    if (p.status && bot) {
      const statusText =
        (doing && PASTIME_LABELS[doing]) ||
        bot.activity.label ||
        (pose.moving ? 'Strolling' : 'Free');
      if (caches.statuses.get(pose.id) !== statusText) {
        caches.statuses.set(pose.id, statusText);
        p.status.textContent = statusText;
      }
      const name = `${bot.name}, ${statusText}`;
      if (p.bot.getAttribute('aria-label') !== name) p.bot.setAttribute('aria-label', name);
    }

    const nextFacing: Facing = {
      rise,
      flip: pose.dir < 0,
      look: pose.look,
      napping: doing === 'nap',
    };
    const key = `${nextFacing.flip}:${nextFacing.look}:${nextFacing.napping}:${rise}`;
    if (caches.facing.get(pose.id) !== key) {
      caches.facing.set(pose.id, key);
      p.setFacing?.(nextFacing);
    }

    const kind = bot ? bubbleKind(bot.activity.state, bot.with, pose.settled) : null;
    if (p.bubble) p.bubble.hidden = !kind;
    if (kind && p.bubble && bot) {
      const measured = measure(p.bubble, `${kind}:${bot.activity.label}`, caches.sizes, pose.id);
      if (!measured.w || !measured.h) unmeasured = true;
      requests.push({
        id: pose.id,
        el: p.bubble,
        tail: p.tail ?? null,
        kind,
        priority: BUBBLE_PRIORITY[kind],
        anchorX: proj.px + (kind === 'wait' || kind === 'sleep' ? drawn * 0.34 : 0),
        headY: headTop,
        drawn,
        width: measured.w,
        height: measured.h,
      });
    }
    if (pose.behaviour.attention && pose.settled) attention = true;
  }

  for (const placed of layoutBubbles(requests, sz, heads, caches.controls)) {
    const el = placed.el;
    if (el.dataset.mode !== placed.mode) {
      el.dataset.mode = placed.mode;
      if (el.tagName === 'BUTTON') {
        const mini = placed.mode === 'mini';
        el.inert = mini;
        if (mini) el.setAttribute('aria-hidden', 'true');
        else el.removeAttribute('aria-hidden');
      }
    }
    el.hidden = placed.mode === 'hidden';
    if (placed.mode === 'hidden') continue;
    put(
      el,
      'transform',
      `translate3d(${placed.left.toFixed(1)}px, ${placed.top.toFixed(1)}px, 0px)`,
    );
    put(el, 'zIndex', String(BUBBLE_Z + (10 - placed.priority)));
    if (placed.tail) {
      placed.tail.hidden = !placed.tailVisible;
      put(placed.tail, 'transform', `translateX(${placed.tailX.toFixed(1)}px)`);
    }
  }

  return { attention, unmeasured };
}

export function World({
  backdrop,
  bots: given,
  scene,
  onOpen,
  onWarm,
  still = false,
  sky,
  clockTime,
  lightsOverride = null,
  onToggleLights,
  clock,
  now: nowFn,
  className,
}: WorldProps) {
  const bots = useMemo(() => {
    const ids = new Set(given.map((b) => b.id));
    return given.map((b) =>
      b.with && (!ids.has(b.with) || b.with === b.id) ? { ...b, with: null } : b,
    );
  }, [given]);
  const root = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<SceneSize | null>(null);
  const [arrangement, setArrangement] = useState<Arrangement | null>(null);
  const reduced = usePrefersReducedMotion();
  const isStill = still || reduced;
  const sim = useRef<Sim | null>(null);
  const caches = useRef<FrameCaches>({
    controls: [],
    parts: new Map(),
    facing: new Map(),
    statuses: new Map(),
    sizes: new Map(),
  });
  const ticket = useRef<FaceTicket | null>(null);
  const botById = useMemo(() => new Map(bots.map((bot) => [bot.id, bot])), [bots]);
  const latest = useRef({ botById, scene, size, isStill, nowFn });
  const latestArrangement = useRef<Arrangement | null>(null);
  const lamps = lightsOverride ?? sky?.lamps ?? false;
  const latestLamps = useRef(lamps);
  useLayoutEffect(() => {
    latest.current = { botById, scene, size, isStill, nowFn };
    latestLamps.current = lamps;
  }, [botById, scene, size, isStill, nowFn, lamps]);

  const inputs = useMemo(
    () => bots.map((b) => ({ id: b.id, state: b.activity.state, with: b.with ?? null })),
    [bots],
  );

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measureRoot = () => {
      const next = { w: el.clientWidth, h: el.clientHeight };
      setSize((current) =>
        current && current.w === next.w && current.h === next.h ? current : next,
      );
    };
    measureRoot();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measureRoot);
      return () => window.removeEventListener('resize', measureRoot);
    }
    const observer = new ResizeObserver(measureRoot);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!size || !size.w || !size.h) return;
    const t = latest.current.nowFn?.() ?? performance.now();
    if (!sim.current)
      sim.current = createWorld(scene.layout(size), inputs, t, {
        still: isStill,
        lights: latestLamps.current,
      });
    else {
      sim.current.layout = scene.layout(size);
      sim.current.still = isStill;
      syncBots(sim.current, inputs, t);
      step(sim.current, t);
    }
    latestArrangement.current = sim.current.arrangement;
    setArrangement(sim.current.arrangement);
    showLights(root.current, sim.current);
    ticket.current?.wake();
  }, [size, scene, inputs, isStill]);

  useEffect(() => {
    if (!sim.current) return;
    setLights(sim.current, lamps, latest.current.nowFn?.() ?? performance.now());
    showLights(root.current, sim.current);
    ticket.current?.wake();
  }, [lamps]);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    caches.current.controls = Array.from(
      el.querySelectorAll<HTMLButtonElement>('button.ws'),
      (button) => {
        const { offsetLeft: left, offsetTop: top, offsetWidth, offsetHeight } = button;
        return { left, top, right: left + offsetWidth, bottom: top + offsetHeight };
      },
    );
    ticket.current?.wake();
  }, [size, scene, arrangement]);

  const frame = useCallback((clockNow: number): number => {
    const world = sim.current;
    const { scene: sc, size: sz, botById: byId, isStill: stillNow, nowFn: read } = latest.current;
    if (!world || !sz) return Infinity;
    const t = read ? read() : clockNow;
    const { attention, unmeasured } = renderWorldFrame(world, sc, sz, byId, t, caches.current);

    showLights(root.current, world);
    const current = world.arrangement;
    if (current !== latestArrangement.current) {
      latestArrangement.current = current;
      setArrangement(current);
    }

    if (stillNow) return Infinity;
    const wake = nextWake(world, t) - t;
    if (wake <= 0) return clockNow;
    if (attention) return clockNow + Math.min(wake, 33);
    return clockNow + Math.min(wake, unmeasured ? 120 : Infinity);
  }, []);

  useLayoutEffect(() => {
    if (size && arrangement) frame(performance.now());
  }, [frame, size, arrangement, botById, scene, isStill]);

  useEffect(() => {
    if (!root.current) return;
    const added = (clock ?? faceClock()).add(frame, root.current);
    ticket.current = added;
    return () => {
      added.remove();
      ticket.current = null;
    };
  }, [clock, frame]);

  const register = useCallback((id: string, update: Partial<Parts>) => {
    const current = caches.current.parts.get(id) ?? {};
    if ('bubble' in update) {
      current.bubbleObserver?.disconnect();
      caches.current.sizes.delete(id);
      const label = update.bubble?.querySelector('.wbb-label');
      if (label && typeof ResizeObserver !== 'undefined') {
        current.bubbleObserver = new ResizeObserver(() => {
          caches.current.sizes.delete(id);
          ticket.current?.wake();
        });
        current.bubbleObserver.observe(label);
      }
    }
    caches.current.parts.set(id, Object.assign(current, update));
    ticket.current?.wake();
  }, []);

  useEffect(() => {
    for (const id of [...caches.current.parts.keys()]) {
      if (bots.some((b) => b.id === id)) continue;
      caches.current.parts.delete(id);
      caches.current.facing.delete(id);
      caches.current.statuses.delete(id);
      caches.current.sizes.delete(id);
    }
  }, [bots]);

  const announcement = useNeedsYouAnnouncement(bots);
  const base = size ? scene.botSize(size) : 0;
  const compact = size ? isCompact(size) : false;

  return (
    <div
      ref={root}
      className={`world world--${scene.id}${compact ? ' world--compact' : ''}${className ? ` ${className}` : ''}`}
      data-still={isStill || undefined}
      data-world
      data-room={scene.variant}
      data-sky={sky?.phase}
      style={sky ? ({ '--w-sun': String(sky.light) } as CSSProperties) : undefined}
    >
      {backdrop}
      {size && arrangement && (
        <scene.Set
          w={size.w}
          h={size.h}
          arrangement={arrangement}
          sky={sky}
          clockTime={clockTime}
          onToggleLights={onToggleLights}
        />
      )}
      {size &&
        bots.map((bot) => (
          <WorldBotView
            key={bot.id}
            bot={bot}
            botById={botById}
            size={base}
            still={still}
            register={register}
            onOpen={onOpen}
            onWarm={onWarm}
          />
        ))}
      <ul className="sr-only" aria-label="What each bot is doing">
        {bots.map((bot) => (
          <li key={bot.id}>
            {bot.name}: {bot.activity.label || 'Free'}
          </li>
        ))}
      </ul>
      <div className="sr-only" aria-live="polite" data-world-announcer>
        {announcement}
      </div>
    </div>
  );
}

function showLights(el: HTMLElement | null, world: Sim) {
  if (!el) return;
  const lit = world.lights.on ? 'on' : 'off';
  if (el.dataset.lights !== lit) el.dataset.lights = lit;
}

const written = new WeakMap<HTMLElement, Record<string, string>>();

function put(
  el: HTMLElement,
  prop: 'transform' | 'zIndex' | 'opacity' | 'width' | 'height' | '--key-light',
  value: string,
) {
  let last = written.get(el);
  if (!last) written.set(el, (last = {}));
  if (last[prop] === value) return;
  last[prop] = value;
  if (prop === '--key-light') el.style.setProperty(prop, value);
  else el.style[prop] = value;
}

function measure(
  el: HTMLElement,
  text: string,
  cache: Map<string, { text: string; w: number; h: number }>,
  id: string,
) {
  const known = cache.get(id);
  if (known && known.text === text) return known;
  const mode = el.dataset.mode;
  if (mode && mode !== 'full') el.dataset.mode = 'full';
  const wasHidden = el.hidden;
  el.hidden = false;
  const next = { text, w: el.offsetWidth, h: el.offsetHeight };
  el.hidden = wasHidden;
  if (mode && mode !== 'full') el.dataset.mode = mode;
  if (next.w && next.h) cache.set(id, next);
  return next;
}
