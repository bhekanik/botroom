import { CommandGroup, CommandItem, CommandShortcut } from '@/components/ui/command';
import { Face } from '@/workspace-context';
import { Glyph } from './Glyph';
import { ITEM } from './item-class';
import type { Action } from './palette-actions';

export function ActionGroup({ actions, busy }: { actions: readonly Action[]; busy: boolean }) {
  if (!actions.length) return null;
  return (
    <CommandGroup heading="Actions">
      {actions.map((action) => (
        <CommandItem
          className={ITEM}
          key={action.key}
          value={`action:${action.key}`}
          disabled={busy}
          onSelect={() => void action.run()}
        >
          <Glyph>
            {action.bot ? (
              <Face botId={action.bot.id} size={20} decorative className="size-5" />
            ) : (
              action.icon
            )}
          </Glyph>
          <span className="min-w-0 flex-1 line-clamp-2">{action.label}</span>
          {action.shortcut && <CommandShortcut>{action.shortcut}</CommandShortcut>}
        </CommandItem>
      ))}
    </CommandGroup>
  );
}
