import { Children, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button-variants';
import { cn } from '@/lib';

export function KeyHelp({
  url,
  linkLabel = 'Get a key',
  steps,
  cost,
}: {
  url: string;
  linkLabel?: string;
  steps: ReactNode[];
  cost?: string;
}) {
  return (
    <div className="flex flex-col gap-2 text-sm text-muted-foreground">
      <ol className="flex list-decimal flex-col gap-1 pl-5">
        {Children.map(steps, (step) => (
          <li className="pl-1">{step}</li>
        ))}
      </ol>
      {cost && <p>What it costs: {cost}</p>}
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(buttonVariants({ variant: 'outline' }), 'w-fit')}
      >
        {linkLabel}
        <ExternalLink aria-hidden className="size-3.5" strokeWidth={1.75} />
      </a>
    </div>
  );
}
