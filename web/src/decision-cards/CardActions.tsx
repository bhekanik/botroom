import type { ReactNode } from 'react';
import { cn } from '@/lib';
import { HELD_REASON } from './decision-state';
import { visualOrder, type CardAction } from './card-shortcuts';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';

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

const TONE = {
  primary: 'default',
  destructive: 'destructive',
  quiet: 'ghost',
  link: 'link',
  secondary: 'outline',
} as const;

function placement(tone: CardAction['tone'], inline: boolean | undefined) {
  if (tone === 'primary') return inline ? 'order-last' : 'sm:order-last';
  if (tone === 'quiet') return inline ? 'mr-auto' : 'sm:mr-auto';
  return '';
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
    <Button
      type={action.type ?? 'button'}
      disabled={action.disabled || held}
      title={held ? HELD_REASON : undefined}
      onClick={action.type === 'submit' ? undefined : action.onClick}
      aria-keyshortcuts={hotkey <= 3 ? String(hotkey) : undefined}
      variant={TONE[action.tone ?? 'secondary']}
      className={
        action.tone === 'link'
          ? 'min-h-8 px-1 py-1 justify-start text-left font-normal text-muted-foreground no-underline hover:underline sm:text-right'
          : cn('px-3.5 text-base', !inline && 'h-11 sm:h-8', placement(action.tone, inline))
      }
    >
      {action.label}
      {!action.disabled && !held && hotkey <= 3 && (
        <Kbd
          aria-hidden
          data-key={hotkey}
          className="hidden bg-current/15 text-current group-focus-visible/card:inline-flex after:content-[attr(data-key)]"
        />
      )}
    </Button>
  );
}
