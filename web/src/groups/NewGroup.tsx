import { ChevronLeft } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import { cn } from '@/lib';
import { Switch } from '@/components/ui/switch';
import { useWorkspace } from '@/workspace-context';
import { NewGroupFirstMessage } from './NewGroupFirstMessage';
import { ChosenMembers, MemberPicker, SharingNote } from './NewGroupMembers';
import { useNewGroup, type NewGroupState } from './use-new-group';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { buttonVariants } from '@/components/ui/button-variants';

function NewGroupHeader({
  narrow,
  busy,
  onCancel,
}: {
  narrow: boolean;
  busy: boolean;
  onCancel: () => void;
}) {
  return (
    <div
      className={cn(
        'flex h-14 shrink-0 items-center gap-3 border-b border-border',
        narrow ? 'relative justify-center px-3 pt-[env(safe-area-inset-top)]' : 'px-5',
      )}
    >
      {narrow && (
        <Link
          to="/"
          aria-label="All bots and groups"
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'icon-lg' }),
            'absolute left-2 rounded-full',
          )}
        >
          <ChevronLeft className="size-5" strokeWidth={1.75} />
        </Link>
      )}
      <h1 className="text-base font-medium text-foreground">New group</h1>
      <Button
        onClick={onCancel}
        disabled={busy}
        variant="ghost"
        className={cn(narrow ? 'absolute right-2' : 'ml-auto')}
      >
        Cancel
      </Button>
    </div>
  );
}

function NewGroupSettings({ name, setName, keep, setKeep }: NewGroupState) {
  return (
    <div className="flex flex-col gap-3 pb-4">
      <Label className="sr-only" htmlFor="group-name">
        Group name
      </Label>
      <Input
        id="group-name"
        value={name}
        maxLength={80}
        onChange={(event) => setName(event.target.value)}
        placeholder="Name this group (optional)"
      />
      <div className="flex items-center gap-3 px-1">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base text-foreground">Keep this group</span>
          <span className="text-sm text-muted-foreground">Off: tidied after 3 quiet days.</span>
        </div>
        <Switch checked={keep} onCheckedChange={setKeep} aria-label="Keep this group" />
      </div>
    </div>
  );
}

export function NewGroup() {
  const { openHome, narrow } = useWorkspace();
  const draft = useNewGroup();
  return (
    <section aria-label="New group" className="flex h-full min-h-0 flex-col">
      <NewGroupHeader narrow={narrow} busy={draft.busy} onCancel={openHome} />
      <div className="scroll-quiet min-h-0 flex-1 overflow-y-auto">
        <div
          className={cn(
            'mx-auto flex w-full max-w-[600px] flex-col gap-5 px-4 sm:px-6',
            narrow ? 'pt-4' : 'pt-8',
          )}
        >
          <ChosenMembers {...draft} />
          <MemberPicker {...draft} />
          <SharingNote {...draft} />
          <NewGroupSettings {...draft} />
        </div>
      </div>
      <NewGroupFirstMessage {...draft} />
    </section>
  );
}
