import { CircleAlert } from 'lucide-react';
import { cn, keyed } from '@/lib';
import { explainCommand } from './explain';

export function CommandExplanation({ command }: { command: string }) {
  const explanation = explainCommand(command);
  if (!explanation.steps.length && !explanation.flags.length && !explanation.prefix) return null;
  return (
    <div className="flex flex-col gap-2 text-sm" data-command-explanation>
      {explanation.prefix && (
        <p>
          {explanation.prefix.count === 1
            ? 'One environment variable is'
            : `${explanation.prefix.count} environment variables are`}{' '}
          set before this runs
          {explanation.prefix.names.length > 0
            ? ` (${explanation.prefix.names.join(', ')}${explanation.prefix.count > explanation.prefix.names.length ? ', …' : ''})`
            : ''}
          . The command itself starts at{' '}
          <code className="rounded bg-muted px-1 py-0.5 text-[0.95em]">
            {explanation.prefix.program}
          </code>
          .
        </p>
      )}
      {explanation.steps.length > 0 && (
        <div>
          <p className="font-medium text-foreground/90">What this does</p>
          <ol className="mt-1 flex list-decimal flex-col gap-0.5 pl-5">
            {keyed(explanation.steps, (step) => step.text).map(({ key, item: step }) => (
              <li key={key} className="min-w-0 break-words">
                {step.join && (
                  <span className="mr-1.5 inline-block rounded bg-muted px-1.5 text-xs font-medium text-muted-foreground">
                    {step.join}
                  </span>
                )}
                {step.text}
              </li>
            ))}
          </ol>
          {explanation.moreSteps > 0 && (
            <p className="mt-1 text-xs">
              …and {explanation.moreSteps} more step{explanation.moreSteps === 1 ? '' : 's'}.
            </p>
          )}
        </div>
      )}
      {explanation.flags.length > 0 && (
        <ul className="flex flex-col gap-1">
          {explanation.flags.map((flag) => (
            <li
              key={flag.text}
              className={cn(
                'flex items-start gap-1.5',
                flag.level === 'danger' ? 'text-destructive' : 'text-foreground/80',
              )}
            >
              <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
              <span className="min-w-0 break-words">{flag.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
