import { useSettingsNavigation } from '@/routes';
import type { ReasonStep } from '../../../contracts/display/failure-reasons.ts';
import { Button } from '@/components/ui/button';

export function ReasonStepNote({ step }: { step: ReasonStep }) {
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="text-muted-foreground">{step.text}</p>
      <ReasonStepLinks step={step} />
    </div>
  );
}

export function ReasonStepLinks({ step }: { step: Pick<ReasonStep, 'buttons' | 'link'> }) {
  const settings = useSettingsNavigation();
  return (
    <>
      {(step.buttons.length > 0 || step.link) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {step.buttons.map((item) => (
            <Button
              key={item.label}
              onClick={() => settings.open(item.to)}
              variant="link"
              className="no-underline hover:underline text-foreground"
            >
              {item.label}
            </Button>
          ))}
          {step.link && (
            <a
              href={step.link.href}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-foreground underline-offset-4 hover:underline"
            >
              {step.link.label}
            </a>
          )}
        </div>
      )}
    </>
  );
}
