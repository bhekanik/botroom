import { Check, X } from 'lucide-react';
import { CopyButton, Group, Row, StatusDot } from '@/forms';
import { cn } from '@/lib';
import { SETUP_STEPS, stepState, type ReportedStep, type Shown } from './computer-setup-steps';

function Mark({ state }: { state: Shown }) {
  if (state === 'done') return <Check aria-hidden className="size-4" strokeWidth={1.75} />;
  if (state === 'failed')
    return <X aria-hidden className="size-4 text-destructive" strokeWidth={1.75} />;
  if (state === 'running') return <StatusDot tone="attention" />;
  return <span aria-hidden className="size-2 rounded-full ring-1 ring-input" />;
}

const commandOf = (fix: string) => fix.replace(/^Run:\s*/, '');

export function StepNote({ step, inset = false }: { step: ReportedStep; inset?: boolean }) {
  return (
    <span className={cn('flex flex-col gap-2', inset && 'pl-7')}>
      {step.detail && <span>{step.detail}</span>}
      {step.fix && (
        <span className="flex items-start gap-2">
          <code className="min-w-0 flex-1 font-mono text-xs [overflow-wrap:anywhere]">
            {step.fix}
          </code>
          <CopyButton value={commandOf(step.fix)} label="Copy fix" className="size-7" />
        </span>
      )}
    </span>
  );
}

export function ComputerSetupSteps({ steps, online }: { steps: ReportedStep[]; online: boolean }) {
  return (
    <Group title="Setting up">
      {SETUP_STEPS.map(({ id, label }) => {
        const reported = steps.find((step) => step.id === id);
        const state = stepState(reported, online, id);
        return (
          <Row
            key={id}
            label={
              <span
                className={cn(
                  'flex items-center gap-3',
                  state === 'pending' && 'text-muted-foreground',
                )}
              >
                <span className="flex size-4 shrink-0 items-center justify-center">
                  <Mark state={state} />
                </span>
                <span className="min-w-0">{label}</span>
              </span>
            }
            help={
              reported?.detail || reported?.fix ? <StepNote step={reported} inset /> : undefined
            }
          />
        );
      })}
    </Group>
  );
}
