import { BookUser } from 'lucide-react';
import { removeAboutYou, restoreAboutYou, type AboutYouEntry } from '@/data';
import { useSettingsNavigation } from '@/routes';
import { useDecision } from '@/decision-cards';
import { Button } from '@/components/ui/button';

export function AboutYouRecord({ entry }: { entry: AboutYouEntry }) {
  const decision = useDecision(`about-you-${entry.id}`);
  const settings = useSettingsNavigation();
  const toggle = () =>
    void decision.run(() =>
      (entry.removed ? restoreAboutYou : removeAboutYou)(entry.id, entry.revision),
    );
  return (
    <div id={`about-you-${entry.id}`} className="mt-3 flex min-h-8 items-start gap-3 text-sm">
      <span className="flex w-5 shrink-0 justify-center pt-0.5">
        <BookUser aria-hidden className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
      </span>
      <p className="min-w-0 flex-1 text-muted-foreground">
        <span
          className={
            entry.removed && !entry.forgotten
              ? 'line-through decoration-muted-foreground/60'
              : 'text-foreground/90'
          }
        >
          {entry.forgotten
            ? 'Forgotten from About you'
            : entry.removed
              ? 'Removed from About you'
              : 'Remembered about you'}
        </span>
        {entry.forgotten ? (
          <span className="break-words">: your bots can’t save it again</span>
        ) : (
          <>
            : <span className="break-words">{entry.text}</span>
          </>
        )}
        {' · '}
        <Button
          onClick={() => settings.open('about')}
          variant="link"
          className="no-underline hover:underline font-normal"
        >
          About you
        </Button>
        {decision.problem && (
          <span role="alert" className="block text-destructive">
            {decision.problem}
          </span>
        )}
      </p>
      {!entry.forgotten && (
        <Button
          disabled={decision.busy}
          onClick={toggle}
          variant="ghost"
          size="sm"
          className="-mt-0.5 text-foreground/80"
        >
          {entry.removed ? 'Restore' : 'Undo'}
        </Button>
      )}
    </div>
  );
}
