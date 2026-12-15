import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { RotateCcw, Shuffle } from 'lucide-react';
import { cn } from '@/lib';
import {
  BotFace,
  BODIES,
  COLOR_HEX,
  COLORS,
  EYE_STYLES,
  type ActivityState,
  type FaceSpec,
} from '@/faces';

const PREVIEW_CYCLE: ActivityState[] = ['idle', 'thinking', 'done'];
const CYCLE_MS = 2000;

export function usePreviewCycle(active: boolean): ActivityState {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!active) {
      setStep(0);
      return;
    }
    const timer = setInterval(() => setStep((s) => (s + 1) % PREVIEW_CYCLE.length), CYCLE_MS);
    return () => clearInterval(timer);
  }, [active]);
  return active ? PREVIEW_CYCLE[step]! : 'idle';
}

const BODY_NAMES: Record<FaceSpec['body'], string> = {
  blob: 'Blob',
  pebble: 'Pebble',
  squircle: 'Squircle',
  capsule: 'Capsule',
  drop: 'Drop',
  shield: 'Shield',
  hexagon: 'Hexagon',
  diamond: 'Diamond',
  star: 'Star',
  cloud: 'Cloud',
  heart: 'Heart',
  clover: 'Clover',
};
const EYE_NAMES: Record<FaceSpec['eyes'], string> = {
  pill: 'Pill eyes',
  round: 'Round eyes',
  slit: 'Slit eyes',
};

function pick<T>(items: readonly T[], not?: T): T {
  const pool = items.length > 1 && not !== undefined ? items.filter((item) => item !== not) : items;
  return pool[Math.floor(Math.random() * pool.length)]!;
}

function shuffleFace(current: FaceSpec): FaceSpec {
  return {
    v: 1,
    body: pick(BODIES, current.body),
    color: pick(COLORS, current.color),
    eyes: pick(EYE_STYLES),
    eyeScale: 1,
  };
}

export function FaceEditor({
  value,
  onChange,
  defaultFace,
  preview,
  footer,
  className,
}: {
  value: FaceSpec;
  onChange: (face: FaceSpec) => void;
  defaultFace: FaceSpec;
  preview?: { label: string };
  footer?: ReactNode;
  className?: string;
}) {
  const cycle = usePreviewCycle(!!preview);
  const set = (patch: Partial<FaceSpec>) => onChange({ ...value, ...patch });
  const isDefault =
    value.body === defaultFace.body &&
    value.color === defaultFace.color &&
    value.eyes === defaultFace.eyes &&
    value.eyeScale === defaultFace.eyeScale;
  return (
    <div className={cn('flex flex-col gap-4', className)}>
      {preview && (
        <div className="flex justify-center">
          <BotFace face={value} state={cycle} size={96} label={preview.label} />
        </div>
      )}
      <Group label="Body">
        <div
          role="radiogroup"
          aria-label="Body"
          className="grid grid-cols-6 gap-1"
          onKeyDown={arrowKeys}
        >
          {BODIES.map((body) => (
            <Choice
              key={body}
              checked={value.body === body}
              label={BODY_NAMES[body]}
              onSelect={() => set({ body })}
            >
              <BotFace face={{ ...value, body }} state="idle" size={32} paused />
            </Choice>
          ))}
        </div>
      </Group>
      <Group label="Colour">
        <div
          role="radiogroup"
          aria-label="Colour"
          className="flex flex-wrap gap-1.5"
          onKeyDown={arrowKeys}
        >
          {COLORS.map((color) => (
            <button
              key={color}
              type="button"
              role="radio"
              aria-checked={value.color === color}
              aria-label={color[0]!.toUpperCase() + color.slice(1)}
              tabIndex={value.color === color ? 0 : -1}
              onClick={() => set({ color })}
              className={cn(
                'flex size-8 items-center justify-center rounded-full outline-none transition-shadow duration-[120ms] focus-visible:ring-2 focus-visible:ring-ring/60',
                value.color === color
                  ? 'ring-2 ring-foreground ring-offset-2 ring-offset-popover'
                  : 'hover:ring-1 hover:ring-border',
              )}
            >
              <Swatch hex={COLOR_HEX[color]} />
            </button>
          ))}
        </div>
      </Group>
      <Group label="Eyes">
        <div role="radiogroup" aria-label="Eyes" className="flex gap-1" onKeyDown={arrowKeys}>
          {EYE_STYLES.map((eyes) => (
            <Choice
              key={eyes}
              checked={value.eyes === eyes}
              label={EYE_NAMES[eyes]}
              onSelect={() => set({ eyes })}
            >
              <BotFace face={{ ...value, eyes }} state="idle" size={32} paused />
            </Choice>
          ))}
        </div>
      </Group>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onChange(shuffleFace(value))}
          className="flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-sm text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground"
        >
          <Shuffle aria-hidden className="size-4" strokeWidth={1.75} />
          Shuffle
        </button>
        <button
          type="button"
          disabled={isDefault}
          onClick={() => onChange(defaultFace)}
          className="flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-sm text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground disabled:opacity-40 disabled:hover:bg-transparent"
        >
          <RotateCcw aria-hidden className="size-4" strokeWidth={1.75} />
          Reset
        </button>
        {footer && <div className="ml-auto flex items-center gap-2">{footer}</div>}
      </div>
    </div>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function Swatch({ hex }: { hex: string }) {
  return <span aria-hidden className="size-6 rounded-full" style={{ background: hex }} />;
}

function Choice({
  checked,
  label,
  onSelect,
  children,
}: {
  checked: boolean;
  label: string;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-label={label}
      title={label}
      tabIndex={checked ? 0 : -1}
      onClick={onSelect}
      className={cn(
        'flex size-10 items-center justify-center rounded-[10px] outline-none transition-colors duration-[120ms] focus-visible:ring-2 focus-visible:ring-ring/60',
        checked ? 'bg-accent ring-1 ring-ring/60' : 'hover:bg-accent/60',
      )}
    >
      {children}
    </button>
  );
}

function arrowKeys(event: KeyboardEvent<HTMLDivElement>) {
  const delta =
    event.key === 'ArrowRight' || event.key === 'ArrowDown'
      ? 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
        ? -1
        : 0;
  if (!delta) return;
  const radios = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
  const index = radios.indexOf(document.activeElement as HTMLButtonElement);
  const next = radios[(index + delta + radios.length) % radios.length];
  if (!next) return;
  event.preventDefault();
  next.focus();
  next.click();
}
