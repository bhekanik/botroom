import type { ReactNode } from 'react';
import { cn } from '@/lib';
import { HELD_REASON } from './decision-state';
import { visualOrder, type CardAction } from './card-shortcuts';

export function CardActions({
  actions,
  held,
  inlineActions,
  menu,
}: {
  actions: CardAction[];
  held: boolean;
  inlineActions: boolean | undefined;
  menu: ReactNode;
}) {
  const ordered = visualOrder(actions);
  const keyOf = (action: CardAction) => ordered.indexOf(action) + 1;
  const button = (action: CardAction) => (
    <ActionButton
      key={action.label}
      action={action}
      hotkey={keyOf(action)}
      inline={inlineActions}
      held={held}
    />
  );

  return (
    <>
      {held && (
        <p role="status" data-held className="mt-3 text-sm text-muted-foreground">
          {HELD_REASON} You can decide once Botroom is back.
        </p>
      )}
      <div
        data-decisions
        data-compact-pair={
          (!inlineActions &&
            !menu &&
            actions.length === 2 &&
            actions[0]?.tone === 'secondary' &&
            actions[1]?.tone === 'primary') ||
          undefined
        }
        className={cn(
          'mt-4 flex gap-2',
          inlineActions
            ? 'flex-row flex-wrap items-center justify-end'
            : 'flex-col-reverse sm:flex-row sm:items-center sm:justify-end',
        )}
      >
        {menu && (
          <div data-card-menu className="flex sm:mr-auto">
            {menu}
          </div>
        )}
        {actions.filter((action) => action.tone !== 'link').map((action) => button(action))}
      </div>
      {actions.some((action) => action.tone === 'link') && (
        <div data-link-actions className="mt-1 flex flex-col items-start sm:items-end">
          {actions.filter((action) => action.tone === 'link').map((action) => button(action))}
        </div>
      )}
    </>
  );
}

function buttonTone(tone: CardAction['tone'], inline: boolean | undefined) {
  switch (tone) {
    case 'primary':
      return cn(
        'bg-primary text-primary-foreground hover:bg-primary/90',
        inline ? 'order-last' : 'sm:order-last',
      );
    case 'destructive':
      return 'border border-destructive/60 text-destructive hover:bg-destructive/10';
    case 'quiet':
      return cn(
        'text-muted-foreground hover:bg-accent hover:text-foreground',
        inline ? 'mr-auto' : 'sm:mr-auto',
      );
    case 'link':
      return 'h-auto min-h-8 whitespace-normal px-1 py-1 text-left text-sm font-normal text-muted-foreground underline-offset-2 hover:text-foreground hover:underline sm:text-right';
    default:
      return 'border border-input bg-transparent text-foreground hover:bg-accent';
  }
}

function ActionButton({
  action,
  hotkey,
  inline,
  held,
}: {
  action: CardAction;
  hotkey: number;
  inline: boolean | undefined;
  held: boolean;
}) {
  return (
    <button
      type={action.type ?? 'button'}
      disabled={action.disabled || held}
      title={held ? HELD_REASON : undefined}
      onClick={action.type === 'submit' ? undefined : action.onClick}
      aria-keyshortcuts={hotkey <= 3 ? String(hotkey) : undefined}
      className={cn(
        'rounded-[8px] px-3.5 text-base font-medium transition-[background-color,opacity] duration-[120ms] ease-[var(--ease-quiet)] disabled:opacity-50',
        inline ? 'h-8' : 'h-11 sm:h-8',
        buttonTone(action.tone, inline),
      )}
    >
      {action.label}
      {!action.disabled && !held && hotkey <= 3 && (
        <kbd
          aria-hidden
          data-key={hotkey}
          className="ml-1.5 hidden font-sans text-xs opacity-60 group-focus-visible/card:inline after:content-[attr(data-key)]"
        />
      )}
    </button>
  );
}
