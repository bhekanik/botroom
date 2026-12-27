import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { Check, ChevronRight, Clock, X } from 'lucide-react';
import { cardDismissalKey } from '@/data';
import { cn, dismiss, useDismissed } from '@/lib';
import { useArrivalPulse } from '@/live';
import { useCardSpace, useFirstPresentation } from './card-motion-state';
import { Face } from '@/workspace-context';
import { useWorkspace } from '@/workspace-context';
import { useDecisionSeen, useDecisionsHeld } from './decision-state';
import { CardActions } from './CardActions';
import { handleCardShortcut, type CardAction } from './card-shortcuts';
import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Card } from '@/components/ui/card';

const focusTransfers = new Set<string>();

function useCardLifecycle(ref: RefObject<HTMLElement | null>, id: string) {
  const space = useCardSpace();
  const { chatId } = useWorkspace();
  const transferKey = `${chatId}:${id}`;
  useLayoutEffect(() => {
    const el = ref.current;
    if (focusTransfers.delete(transferKey) && document.activeElement === document.body)
      el?.focus({ preventScroll: true });
    return () => {
      space?.settle();
      if (!el?.contains(document.activeElement)) return;
      focusTransfers.add(transferKey);
      const transcript = document.getElementById('transcript');
      requestAnimationFrame(() => {
        if (!focusTransfers.delete(transferKey)) return;
        const now = document.activeElement;
        if (now && now !== document.body) return;
        if (!transcript?.isConnected || (transcript.dataset.transcriptChatId ?? null) !== chatId)
          return;
        const record = document.getElementById(id);
        if (record && transcript.contains(record)) record.focus({ preventScroll: true });
        else
          (document.getElementById('composer-message') ?? transcript).focus({
            preventScroll: true,
          });
      });
    };
  }, [ref, id, space, transferKey, chatId]);
}

function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Collapsible className="mt-3">
      <CollapsibleTrigger render={<Button variant="quiet" className="group/disclosure h-6" />}>
        <ChevronRight
          aria-hidden
          className="size-3.5 transition-transform duration-[120ms] group-data-open/disclosure:rotate-90"
          strokeWidth={1.75}
        />
        {label}
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2">{children}</CollapsibleContent>
    </Collapsible>
  );
}

function useReadOnlyDismissal(
  id: string,
  actions: CardAction[] | undefined,
  form: boolean | undefined,
  inline: boolean | undefined,
  menu: ReactNode,
) {
  const { chatId } = useWorkspace();
  const key = cardDismissalKey(chatId ?? '', id);
  const dismissed = useDismissed();
  if (actions?.length !== 0 || form || inline || menu) return null;
  return { hidden: dismissed.has(key), close: () => dismiss(key) };
}

export function DecisionCard({
  id,
  botId,
  eyebrow,
  time,
  title,
  request,
  children,
  preview,
  exact,
  exactLabel = 'Show exact action',
  actions,
  problem,
  form,
  onSubmit,
  inlineActions,
  crossing,
  menu,
}: {
  id: string;
  botId: string;
  eyebrow: string;
  time?: string;
  title: ReactNode;
  children?: ReactNode;
  request?: { instruction: ReactNode; purpose?: ReactNode };
  preview?: ReactNode;
  exact?: ReactNode;
  exactLabel?: string;
  actions?: CardAction[];
  problem?: string;
  form?: boolean;
  onSubmit?: () => void;
  inlineActions?: boolean;
  crossing?: boolean;
  menu?: ReactNode;
}) {
  const pulse = useArrivalPulse();
  const held = useDecisionsHeld();
  const article = useRef<HTMLElement>(null);
  useCardLifecycle(article, id);
  const entrance = useFirstPresentation(id);
  const decidable = !!actions?.length;
  const readOnly = useReadOnlyDismissal(id, actions, form, inlineActions, menu);
  useDecisionSeen(id, decidable);
  const owned = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const card = article.current,
      focused = owned.current;
    if (
      !card ||
      !focused ||
      focused === card ||
      !(focused instanceof HTMLButtonElement) ||
      !focused.disabled
    )
      return;
    const now = document.activeElement;
    if (now === focused || now === document.body || !now) {
      owned.current = card;
      card.focus({ preventScroll: true });
    }
  });
  if (readOnly?.hidden) return null;
  const Body = form ? 'form' : 'div';
  return (
    <Card
      size="none"
      render={<article />}
      ref={article}
      id={id}
      tabIndex={0}
      onKeyDown={(event) => handleCardShortcut(event, actions, held)}
      onFocus={(event) => {
        if (event.target instanceof HTMLElement) owned.current = event.target;
      }}
      onBlur={(event) => {
        if (!(event.target instanceof HTMLButtonElement && event.target.disabled))
          owned.current = null;
      }}
      aria-label={typeof title === 'string' ? title : eyebrow}
      className={cn(
        'block group/card relative mt-4 scroll-mt-24 p-4 shadow-card outline-none focus-visible:ring-2 focus-visible:ring-foreground/70',
        entrance && 'animate-rise [--rise:4px]',
        entrance && crossing && decidable && 'threshold-line',
        pulse && 'animate-pulse-bot',
      )}
    >
      <Body
        {...(form
          ? {
              onSubmit: (e: React.FormEvent) => {
                e.preventDefault();
                if (!held) onSubmit?.();
              },
            }
          : {})}
        className="flex flex-col"
      >
        <header className="flex h-5 items-center gap-2">
          <Face botId={botId} size={20} decorative />
          <span
            data-eyebrow
            className="min-w-0 flex-1 truncate text-sm font-medium text-muted-foreground"
          >
            {eyebrow}
          </span>
          {time && <span className="tabular shrink-0 text-xs text-muted-foreground">{time}</span>}
        </header>
        <h2 className="mt-3 text-lg font-[550] text-foreground">{title}</h2>
        <DecisionDetails
          request={request}
          preview={preview}
          exact={exact}
          exactLabel={exactLabel}
          problem={problem}
        >
          {children}
        </DecisionDetails>
        {readOnly && (
          <Button variant="ghost" onClick={readOnly.close}>
            Dismiss
          </Button>
        )}
        {decidable && actions && (
          <CardActions actions={actions} held={held} inlineActions={inlineActions} menu={menu} />
        )}
      </Body>
    </Card>
  );
}

function DecisionDetails({
  request,
  children,
  preview,
  exact,
  exactLabel,
  problem,
}: {
  request: { instruction: ReactNode; purpose?: ReactNode } | undefined;
  children: ReactNode;
  preview: ReactNode;
  exact: ReactNode;
  exactLabel: string;
  problem: string | undefined;
}) {
  return (
    <>
      {request && (
        <div className="mt-2 flex flex-col gap-2 text-base">
          <p data-request-instruction className="break-words text-foreground/90">
            {request.instruction}
          </p>
          {request.purpose && (
            <div
              data-request-purpose
              className="flex flex-col gap-0.5 break-words text-muted-foreground"
            >
              <p className="text-sm font-medium text-foreground/90">Why this is needed</p>
              <div>{request.purpose}</div>
            </div>
          )}
        </div>
      )}
      {children && (
        <div className="mt-1 flex flex-col gap-2 text-base text-muted-foreground">{children}</div>
      )}
      {preview && <Disclosure label="Show what would leave">{preview}</Disclosure>}
      {exact && <Disclosure label={exactLabel}>{exact}</Disclosure>}
      {problem && <FieldError className="mt-3">{problem}</FieldError>}
    </>
  );
}

export function CardRecord({
  id,
  verb,
  what,
  time,
  tone = 'done',
  detail,
  after,
  sentence,
  tail,
}: {
  id: string;
  verb: string;
  what: string;
  time?: string;
  tone?: 'done' | 'declined' | 'waiting';
  detail?: string;
  after?: ReactNode;
  sentence?: string;
  tail?: ReactNode;
}) {
  const Icon = tone === 'done' ? Check : tone === 'declined' ? X : Clock;
  const pulse = useArrivalPulse();
  const record = useRef<HTMLDivElement>(null);
  useCardLifecycle(record, id);
  const entrance = useFirstPresentation(id);
  return (
    <div
      ref={record}
      id={id}
      tabIndex={-1}
      className={cn(
        'mt-3 flex min-h-8 items-start gap-3 rounded-[10px] py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-foreground/70',
        entrance && 'animate-rise',
        pulse && 'animate-pulse-bot',
      )}
    >
      <span className="flex w-5 shrink-0 justify-center pt-0.5">
        <Icon aria-hidden className="size-3.5 text-muted-foreground" strokeWidth={2} />
      </span>
      <p className="min-w-0 flex-1 text-muted-foreground">
        {sentence !== undefined ? (
          <span className="text-foreground/90">{sentence}</span>
        ) : (
          <>
            <span className="text-foreground/90">{verb}</span>
            {what ? `: ${what}` : ''}
          </>
        )}
        {time && <span className="tabular"> · {time}</span>}
        {tail}
        {detail && <span className="block text-xs">{detail}</span>}
        {after && <span className="block">{after}</span>}
      </p>
    </div>
  );
}

export function ExactBlock({ children }: { children: ReactNode }) {
  return (
    <pre className="max-h-72 overflow-auto rounded-[10px] border border-border bg-background px-3 py-2 font-mono text-[13px] leading-5 whitespace-pre-wrap break-words text-muted-foreground">
      {children}
    </pre>
  );
}
