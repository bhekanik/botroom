import { useRef, useState, type Ref } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useBusyAction as useAction } from '@/forms';

export type PageAsk = 'scripts' | 'delete';

export function PageConfirm({
  ask,
  botName,
  version,
  onClose,
  onScripts,
  onDelete,
}: {
  ask: PageAsk | null;
  botName: string;
  version: number | null;
  onClose: () => void;
  onScripts?: () => Promise<unknown>;
  onDelete: () => Promise<unknown>;
}) {
  const action = useAction();
  const safe = useRef<HTMLButtonElement>(null);
  const [last, setLast] = useState<PageAsk>('delete');
  if (ask && ask !== last) setLast(ask);
  const kind = ask ?? last;
  const status = action.busy ? 'Working…' : action.problem ? 'Try again' : null;
  const go = async () => {
    const work = kind === 'scripts' ? onScripts : onDelete;
    if (!work) return;
    let done = false;
    await action.run(async () => {
      await work();
      done = true;
    });
    if (done) onClose();
  };
  const close = () => {
    if (!action.busy) {
      action.setProblem('');
      onClose();
    }
  };
  return (
    <AlertDialog
      open={ask !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <AlertDialogContent className="sm:max-w-[440px]" initialFocus={safe}>
        <AlertDialogHeader className="text-left">
          <AlertDialogTitle className="text-left text-lg font-semibold">
            {kind === 'scripts' ? 'Turn scripts on for this version?' : 'Delete this page?'}
          </AlertDialogTitle>
          <AlertDialogDescription className="text-left text-sm text-muted-foreground">
            {kind === 'scripts'
              ? `${botName} made this page after reading outside content. A script on this page could send what it shows to a server on the internet.`
              : 'Every version, its sharing and the link are removed now. The link will say “This page was deleted.”'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {kind === 'scripts' && <ScriptDetails version={version} />}
        {action.problem && (
          <p role="alert" className="text-sm text-destructive">
            {action.problem}
          </p>
        )}
        <ConfirmActions
          kind={kind}
          busy={action.busy}
          status={status}
          safe={safe}
          onConfirm={() => void go()}
          onClose={close}
        />
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ScriptDetails({ version }: { version: number | null }) {
  return (
    <dl className="flex flex-col gap-2 text-sm">
      <div className="grid grid-cols-[88px_1fr] gap-x-3">
        <dt className="text-muted-foreground">Allows</dt>
        <dd>The page’s own code runs, so charts, filters and calculators work.</dd>
      </div>
      <div className="grid grid-cols-[88px_1fr] gap-x-3">
        <dt className="text-muted-foreground">Applies to</dt>
        <dd>
          {version === null ? 'This version only' : `Version ${version} only`}. A newer version made
          after outside content starts with scripts off again.
        </dd>
      </div>
    </dl>
  );
}

function ConfirmActions({
  kind,
  busy,
  status,
  safe,
  onConfirm,
  onClose,
}: {
  kind: PageAsk;
  busy: boolean;
  status: string | null;
  safe: Ref<HTMLButtonElement>;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <AlertDialogFooter>
      {kind === 'scripts' ? (
        <>
          <Button variant="outline" disabled={busy} onClick={onConfirm}>
            {status ?? 'Turn scripts on'}
          </Button>
          <Button ref={safe} disabled={busy} onClick={onClose}>
            Keep scripts off
          </Button>
        </>
      ) : (
        <>
          <AlertDialogCancel ref={safe} disabled={busy}>
            Cancel
          </AlertDialogCancel>
          <Button
            variant="outline"
            disabled={busy}
            onClick={onConfirm}
            className="border-destructive/60 text-destructive hover:bg-destructive/10 hover:text-destructive dark:border-destructive/60 dark:bg-transparent dark:hover:bg-destructive/15"
          >
            {status ?? 'Delete page'}
          </Button>
        </>
      )}
    </AlertDialogFooter>
  );
}
