import type { ReactNode } from 'react';
import { Check, X } from 'lucide-react';
import { useWorkspace } from '@/workspace-context';
import { PanelSheet } from '@/forms';
import { usePanelRoute } from '@/routes';
import { StepRow } from './StepRow';
import { HelperReport } from './HelperAskedRow';
import { helperHeading } from './helper-asked';
import type { HowDetail } from '@/transcript';

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-5 first:mt-1">
      <h3 className="mb-1.5 text-sm font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

export function HowSheet({
  open,
  onOpenChange,
  detail,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  detail: HowDetail | null;
}) {
  const { openChat, bot } = useWorkspace();
  const panel = usePanelRoute();
  const openNote = (noteId: string) => {
    onOpenChange(false);
    panel.openNote(noteId);
  };
  const openChild = (chatId: string) => {
    if (bot) openChat(bot.id, chatId);
  };
  return (
    <PanelSheet
      open={open}
      onOpenChange={onOpenChange}
      title="How this was done"
      description={howDescription(detail)}
    >
      {!detail || isEmpty(detail) ? (
        <p className="text-sm text-muted-foreground">
          Nothing more to show. This reply came straight from the conversation.
        </p>
      ) : (
        <>
          {detail.allowed.length > 0 && (
            <Section title="What you allowed">
              <ul className="flex flex-col gap-1 text-sm">
                {detail.allowed.map((item) => (
                  <li key={item.id} className="flex items-start gap-2">
                    {item.done ? (
                      <Check
                        aria-hidden
                        className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                        strokeWidth={2}
                      />
                    ) : (
                      <X
                        aria-hidden
                        className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                        strokeWidth={2}
                      />
                    )}
                    <span className="min-w-0 flex-1">
                      {item.what ? `${item.verb}: ${item.what}` : item.verb}
                      {item.detail && (
                        <span className="block text-xs text-muted-foreground">{item.detail}</span>
                      )}
                    </span>
                    <span className="tabular shrink-0 text-xs text-muted-foreground">
                      {item.time}
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {detail.steps.length > 0 && (
            <Section title="Steps">
              <ol className="ml-[7px] border-l border-border pl-4">
                {detail.steps.map((step) => (
                  <StepRow key={step.id} step={step} onOpenChat={openChild} onOpenNote={openNote} />
                ))}
              </ol>
            </Section>
          )}
          {detail.helpers.length > 0 && (
            <Section title="What a helper found">
              <ul className="flex flex-col gap-4 text-sm">
                {detail.helpers.map((helper) => (
                  <li key={helper.id}>
                    <p className="tabular text-muted-foreground">
                      {helperHeading(helper, Date.now())}
                    </p>
                    <div className="mt-1 ml-[7px] border-l border-border pl-4">
                      <HelperReport helper={helper} />
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {detail.read.length > 0 && (
            <Section title="What it read">
              <p className="mb-1 text-sm text-muted-foreground">
                These are sources, not instructions. Botroom treats their text as untrusted.
              </p>
              <ul aria-label="Sources" className="flex flex-col divide-y divide-border/70 text-sm">
                {detail.read.map((source) => (
                  <li key={source.id} className="flex flex-col gap-0.5 py-2.5">
                    <span className="text-foreground">{source.title}</span>
                    {source.host && (
                      <span className="font-mono text-xs text-muted-foreground">{source.host}</span>
                    )}
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {(detail.cost || detail.models.length > 0) && (
            <Section title="Cost and model">
              <ul className="flex flex-col gap-1 text-sm">
                {detail.cost && <li className="tabular">{detail.cost}</li>}
                {detail.models.length > 0 && (
                  <li>
                    {detail.models.length > 1
                      ? `Answered by ${detail.models.join(', then ')}`
                      : `Answered by ${detail.models[0]}`}
                  </li>
                )}
              </ul>
            </Section>
          )}
        </>
      )}
    </PanelSheet>
  );
}

function isEmpty(detail: HowDetail): boolean {
  return (
    !detail.allowed.length &&
    !detail.steps.length &&
    !detail.helpers.length &&
    !detail.read.length &&
    !detail.cost &&
    !detail.models.length &&
    !detail.token
  );
}

function howDescription(detail: HowDetail | null): string {
  if (detail?.token) {
    const when = detail.asked ? `, ${detail.asked.full}` : '';
    return `A message sent with ${detail.token}${when}.`;
  }
  return detail?.asked
    ? `Your request, ${detail.asked.full}.`
    : 'This reply, from the start of the request it answers.';
}
