import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { BotroomWordmark } from '@/components';
import { BotFace, usePrefersReducedMotion, type ActivityState, type FaceSpec } from '@/faces';
import { cn } from '@/lib';

export type OnboardingStepId = 'account' | 'model' | 'bot';

const STEPS: readonly { id: OnboardingStepId; label: string }[] = [
  { id: 'account', label: 'Account' },
  { id: 'model', label: 'Model' },
  { id: 'bot', label: 'First bot' },
];

const MARK_FACE: FaceSpec = { v: 1, body: 'blob', color: 'sky', eyes: 'pill', eyeScale: 1 };
const LEFT_COLLEAGUE: FaceSpec = {
  v: 1,
  body: 'pebble',
  color: 'teal',
  eyes: 'round',
  eyeScale: 1,
};
const RIGHT_COLLEAGUE: FaceSpec = {
  v: 1,
  body: 'squircle',
  color: 'amber',
  eyes: 'pill',
  eyeScale: 1,
};

export function WelcomeColleagues({
  primaryFace = MARK_FACE,
  primaryState = 'idle',
  primaryLabel = 'Botroom',
}: {
  primaryFace?: FaceSpec;
  primaryState?: ActivityState;
  primaryLabel?: string;
}) {
  return (
    <div className="flex items-end justify-center gap-3">
      <div className="mb-1 opacity-75">
        <BotFace face={LEFT_COLLEAGUE} state="idle" size={56} paused label="" />
      </div>
      <BotFace face={primaryFace} state={primaryState} size={108} greet label={primaryLabel} />
      <div className="mb-1 opacity-75">
        <BotFace face={RIGHT_COLLEAGUE} state="idle" size={56} paused label="" />
      </div>
    </div>
  );
}

function StepRail({
  step,
  completedSteps,
}: {
  step: OnboardingStepId;
  completedSteps: readonly OnboardingStepId[];
}) {
  const activeIndex = STEPS.findIndex((item) => item.id === step);
  return (
    <nav
      aria-label="Setup progress"
      data-onboarding-steps=""
      className="flex items-center justify-center gap-1 sm:gap-2"
    >
      {STEPS.map((item, index) => {
        const done = completedSteps.includes(item.id) || index < activeIndex;
        const current = item.id === step;
        return (
          <div key={item.id} className="flex shrink-0 items-center gap-1 sm:gap-2">
            <div
              aria-current={current ? 'step' : undefined}
              className={cn(
                'flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium transition-colors duration-[160ms]',
                current && 'bg-foreground text-background',
                done && !current && 'bg-secondary text-foreground',
                !current && !done && 'text-muted-foreground',
              )}
            >
              {done && !current ? (
                <Check aria-hidden className="size-3.5 shrink-0" strokeWidth={2.25} />
              ) : (
                <span className="tabular">{index + 1}</span>
              )}
              <span className={cn(!current && 'hidden sm:inline')}>{item.label}</span>
            </div>
            {index < STEPS.length - 1 && (
              <span
                aria-hidden
                className={cn(
                  'h-px w-2.5 shrink-0 sm:w-5 transition-colors duration-[160ms]',
                  done ? 'bg-foreground/45' : 'bg-border',
                )}
              />
            )}
          </div>
        );
      })}
    </nav>
  );
}

export function OnboardingFrame({
  step,
  completedSteps = [],
  maxWidth = 'narrow',
  topRight,
  children,
}: {
  step?: OnboardingStepId;
  completedSteps?: readonly OnboardingStepId[];
  maxWidth?: 'narrow' | 'wide';
  topRight?: ReactNode;
  children: ReactNode;
}) {
  const reduced = usePrefersReducedMotion();

  return (
    <div className="flex min-h-dvh w-full flex-col bg-background text-foreground">
      <header className="mx-auto grid h-16 w-full max-w-5xl shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 sm:gap-4 sm:px-8">
        <div className="flex min-w-0 items-center">
          <BotroomWordmark size="sm" responsiveText />
        </div>

        <div>{step && <StepRail step={step} completedSteps={completedSteps} />}</div>

        <div className="flex min-w-0 items-center justify-end">{topRight}</div>
      </header>

      <main className="flex flex-1 flex-col items-center justify-center px-4 pt-3 pb-14 sm:px-6 sm:pb-16">
        <div
          className={cn(
            'w-full',
            maxWidth === 'wide' ? 'max-w-[600px]' : 'max-w-[440px]',
            !reduced && 'animate-in fade-in slide-in-from-bottom-2 duration-200',
          )}
        >
          {children}
        </div>
      </main>
    </div>
  );
}
