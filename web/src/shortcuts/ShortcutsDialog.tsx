import { Fragment } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { SHORTCUTS, type ShortcutDef, type ShortcutGroup } from './catalog';
import { isApple, keyCaps, keyText } from './format';
import { helpOpener, setHelpOpen, useHelpOpen } from './help-open';

const GROUPS: readonly ShortcutGroup[] = [
  'Essentials',
  'Chat',
  'Messages',
  'Panels',
  'Lists',
  'Cards',
];

export function ShortcutsDialog() {
  const open = useHelpOpen();
  const defs = Object.values(SHORTCUTS) as ShortcutDef[];
  return (
    <Dialog open={open} onOpenChange={setHelpOpen}>
      <DialogContent
        finalFocus={() => helpOpener() ?? true}
        className="max-h-[85dvh] overflow-y-auto sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            {isApple() ? '⌘ is Command.' : 'Ctrl is Control.'} Shortcuts made of a single character
            never fire while you type.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-5">
          {GROUPS.map((group) => {
            const rows = defs.filter((def) => def.group === group);
            return rows.length ? (
              <section key={group} aria-label={group}>
                <h3 className="pb-1 text-sm font-medium text-muted-foreground">{group}</h3>
                <dl className="flex flex-col">
                  {rows.map((def) => (
                    <div
                      key={def.label}
                      className="flex min-h-9 items-center justify-between gap-4 border-b border-border py-1.5 last:border-b-0"
                    >
                      <dt className="min-w-0 text-base text-foreground">
                        {def.label}
                        {def.when && (
                          <span className="block text-xs text-muted-foreground">{def.when}</span>
                        )}
                      </dt>
                      <dd className="flex shrink-0 items-center gap-1.5">
                        <Keys def={def} />
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ) : null;
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Keys({ def }: { def: ShortcutDef }) {
  const shown = def.range ? [def.keys[0]!, def.keys.at(-1)!] : [...def.keys];
  const joiner = def.range ? '–' : 'or';
  return (
    <>
      {shown.map((press, index) => (
        <Fragment key={press}>
          {index > 0 && (
            <span aria-hidden={def.range} className="text-xs text-muted-foreground">
              {joiner}
            </span>
          )}
          <span className="sr-only">{keyText(press)}</span>
          <KbdGroup aria-hidden>
            {keyCaps(press).map((cap, i) => (
              <Kbd key={i}>{cap}</Kbd>
            ))}
          </KbdGroup>
        </Fragment>
      ))}
    </>
  );
}
