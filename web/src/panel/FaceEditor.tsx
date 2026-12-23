import { useEffect, useState, type ReactNode } from 'react';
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
import { Button } from '@/components/ui/button';
import { RadioGroup, RadioGroupOption } from '@/components/ui/radio-group';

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
        <RadioGroup
          aria-label="Body"
          value={value.body}
          onValueChange={(next) => {
            const body = BODIES.find((option) => option === next);
            if (body) set({ body });
          }}
          className="grid-cols-6 gap-1"
        >
          {BODIES.map((body) => (
            <Choice key={body} value={body} label={BODY_NAMES[body]}>
              <BotFace face={{ ...value, body }} state="idle" size={32} paused />
            </Choice>
          ))}
        </RadioGroup>
      </Group>
      <Group label="Colour">
        <RadioGroup
          aria-label="Colour"
          value={value.color}
          onValueChange={(next) => {
            const color = COLORS.find((option) => option === next);
            if (color) set({ color });
          }}
          className="flex flex-wrap gap-1.5"
        >
          {COLORS.map((color) => (
            <RadioGroupOption
              key={color}
              value={color}
              aria-label={color[0]!.toUpperCase() + color.slice(1)}
              className="size-8 rounded-full transition-shadow duration-[120ms] data-checked:ring-2 data-checked:ring-foreground data-checked:ring-offset-2 data-checked:ring-offset-popover data-unchecked:hover:ring-1 data-unchecked:hover:ring-border"
            >
              <Swatch hex={COLOR_HEX[color]} />
            </RadioGroupOption>
          ))}
        </RadioGroup>
      </Group>
      <Group label="Eyes">
        <RadioGroup
          aria-label="Eyes"
          value={value.eyes}
          onValueChange={(next) => {
            const eyes = EYE_STYLES.find((option) => option === next);
            if (eyes) set({ eyes });
          }}
          className="flex gap-1"
        >
          {EYE_STYLES.map((eyes) => (
            <Choice key={eyes} value={eyes} label={EYE_NAMES[eyes]}>
              <BotFace face={{ ...value, eyes }} state="idle" size={32} paused />
            </Choice>
          ))}
        </RadioGroup>
      </Group>
      <div className="flex items-center gap-1">
        <Button onClick={() => onChange(shuffleFace(value))} variant="ghost">
          <Shuffle aria-hidden className="size-4" strokeWidth={1.75} />
          Shuffle
        </Button>
        <Button disabled={isDefault} onClick={() => onChange(defaultFace)} variant="ghost">
          <RotateCcw aria-hidden className="size-4" strokeWidth={1.75} />
          Reset
        </Button>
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

function Choice({ value, label, children }: { value: string; label: string; children: ReactNode }) {
  return (
    <RadioGroupOption
      value={value}
      aria-label={label}
      title={label}
      className="size-10 rounded-md data-checked:bg-accent data-checked:ring-1 data-checked:ring-ring/60 data-unchecked:hover:bg-accent/60"
    >
      {children}
    </RadioGroupOption>
  );
}
