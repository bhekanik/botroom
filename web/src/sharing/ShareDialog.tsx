import { useState, type ReactNode } from 'react';
import { Check, Lock } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { errorMessage, householdRequest, initials, type Person } from '@/data';
import { useSettingsNavigation } from '@/routes';
import { runInOrder, useOnChange } from '@/lib';

export function Initials({ name, size = 32 }: { name: string; size?: number }) {
  return (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className="flex shrink-0 items-center justify-center rounded-full bg-accent text-xs font-medium tracking-wide text-muted-foreground"
    >
      {name.trim() ? initials(name) : '?'}
    </span>
  );
}

export function InviteSomeoneButton({
  onBeforeOpen,
  className,
}: {
  onBeforeOpen?: () => void;
  className?: string;
}) {
  const settings = useSettingsNavigation();
  return (
    <Button
      variant="outline"
      className={className}
      onClick={() => {
        onBeforeOpen?.();
        householdRequest.pending = true;
        settings.open('account');
      }}
    >
      Invite someone
    </Button>
  );
}

export function ShareDialog({
  open,
  onOpenChange,
  title,
  subtitle,
  face,
  people,
  sharedWith,
  gets,
  keeps,
  note,
  onShare,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle: string;
  face: ReactNode;
  people: Person[];
  sharedWith: string[];
  gets: (name: string) => string[];
  keeps: string[];
  note: (name: string) => string;
  onShare: (person: string, shared: boolean) => Promise<unknown>;
}) {
  const [overrides, setOverrides] = useState(() => new Map<string, boolean>());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useOnChange(open, () => {
    if (!open) return;
    setOverrides(new Map());
    setProblem('');
  });
  const shared = new Set(sharedWith);
  const wanted = (person: string) => overrides.get(person) ?? shared.has(person);
  const changes = people.filter((person) => wanted(person.key) !== shared.has(person.key));
  const first = people[0]?.name ?? 'them';
  const share = async () => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      await runInOrder(changes, (person) => onShare(person.key, wanted(person.key)));
      onOpenChange(false);
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!busy) onOpenChange(value);
      }}
    >
      <DialogContent className="max-w-[460px] gap-0 p-6">
        <div className="flex items-start gap-4 pr-6">
          <span className="shrink-0">{face}</span>
          <div className="flex min-w-0 flex-col gap-1 pt-1">
            <DialogTitle className="text-xl font-semibold leading-7">{title}</DialogTitle>
            <DialogDescription>{subtitle}</DialogDescription>
          </div>
        </div>
        {people.length === 0 ? (
          <div className="mt-5 flex flex-col items-start gap-3">
            <p className="text-sm text-muted-foreground">
              There’s no one else in this workspace yet. Sharing needs at least one other person.
            </p>
            <InviteSomeoneButton onBeforeOpen={() => onOpenChange(false)} />
          </div>
        ) : (
          <ul aria-label="People" className="mt-5 flex flex-col gap-2">
            {people.map((person) => (
              <li
                key={person.key}
                className="flex h-14 items-center gap-3 rounded-[12px] border border-border px-3"
              >
                <Initials name={person.name} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-base text-foreground">{person.name}</span>
                  {person.email && (
                    <span className="truncate text-xs text-muted-foreground">{person.email}</span>
                  )}
                </span>
                <Switch
                  checked={wanted(person.key)}
                  disabled={busy}
                  aria-label={`Share with ${person.name}`}
                  onCheckedChange={(value) =>
                    setOverrides((current) => new Map(current).set(person.key, value))
                  }
                />
              </li>
            ))}
          </ul>
        )}
        <div className="mt-5 grid grid-cols-2 gap-5">
          <div>
            <h3 className="pb-2 text-xs font-medium text-muted-foreground">What {first} gets</h3>
            <ul className="flex flex-col gap-2 text-sm text-foreground">
              {gets(first).map((line) => (
                <li key={line} className="flex gap-2">
                  <Check
                    aria-hidden
                    className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                    strokeWidth={2}
                  />
                  {line}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="pb-2 text-xs font-medium text-muted-foreground">Stays yours</h3>
            <ul className="flex flex-col gap-2 text-sm text-foreground">
              {keeps.map((line) => (
                <li key={line} className="flex gap-2">
                  <Lock
                    aria-hidden
                    className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                    strokeWidth={2}
                  />
                  {line}
                </li>
              ))}
            </ul>
          </div>
        </div>
        <p className="mt-5 text-sm text-muted-foreground">{note(first)}</p>
        {problem && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {problem}
          </p>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void share()} disabled={busy || !changes.length}>
            {busy
              ? 'Saving…'
              : changes.length > 0 && changes.every((person) => !wanted(person.key))
                ? 'Stop sharing'
                : 'Share'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
