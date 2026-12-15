import { useSettingsNavigation } from '@/routes';
import type { ReasonStep } from '../../../contracts/display/failure-reasons.ts';

export function ReasonStepNote({ step }: { step: ReasonStep }) {
  const settings = useSettingsNavigation();
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="text-muted-foreground">{step.text}</p>
      {(step.buttons.length > 0 || step.link) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {step.buttons.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => settings.open(item.to)}
              className="font-medium text-foreground underline-offset-4 hover:underline"
            >
              {item.label}
            </button>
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
    </div>
  );
}
