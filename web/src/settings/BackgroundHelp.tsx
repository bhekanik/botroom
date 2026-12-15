import { type BackgroundEntry } from '@/data';

export function BackgroundHelp({
  label,
  help,
  entry,
  off,
  reason,
  sameModel,
}: {
  label: string;
  help: string;
  entry: BackgroundEntry;
  off: boolean;
  reason: string | null;
  sameModel: boolean;
}) {
  if (off)
    return (
      <>
        Off. Choose a model to have it read each request first; replies then start several seconds
        later.
      </>
    );
  if (!entry.model)
    return (
      <>
        <span className="text-destructive">
          {label} won’t run for you: none of your own models can run it.
        </span>
        {reason && <span className="mt-0.5 block text-destructive">{reason}.</span>}
        <span className="mt-0.5 block">
          Add your own OpenRouter key or another provider, above.
        </span>
      </>
    );
  return (
    <>
      {help}
      {reason && <span className="mt-0.5 block text-destructive">{reason}.</span>}
      <span className="mt-0.5 block text-foreground/80">Using: {entry.model.name}</span>
      <span className="mt-0.5 block">
        If it fails:{' '}
        {sameModel ? 'same model elsewhere, then your fallback list' : 'your fallback list'}
      </span>
    </>
  );
}
