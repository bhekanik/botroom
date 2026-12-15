import { cn } from '@/lib';

export const AA_SITE = 'https://artificialanalysis.ai/';

export function MeasuredAttribution({ className }: { className?: string }) {
  return (
    <p className={cn('text-[11px] leading-4 text-muted-foreground', className)}>
      Intelligence:{' '}
      <a
        href={AA_SITE}
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-2 hover:text-foreground"
      >
        Artificial Analysis
      </a>{' '}
      · Speed: OpenRouter
    </p>
  );
}
