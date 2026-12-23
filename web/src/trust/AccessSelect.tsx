import { useState } from 'react';
import { setComputerAccess } from '@/data';
import { useWorkspace } from '@/workspace-context';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { InlineError, QuietSelect } from '@/forms';
import { useAction } from '@/forms';
import { ACCESS_COPY, ACCESS_OPTIONS, type AccessLevel } from './copy';
import { workerAccess } from './data';
import { Card } from '@/components/ui/card';

export function AccessRow({ worker }: { worker: { id: string; name: string } }) {
  const { state, refresh } = useWorkspace();
  const { level, enabledLocally } = workerAccess(state.workers.find((w) => w.id === worker.id));
  const action = useAction();
  const [confirming, setConfirming] = useState(false);
  const save = (next: AccessLevel) =>
    action.run(`access:${worker.id}`, async () => {
      await setComputerAccess(worker.id, next);
      await refresh();
    });
  const choose = (next: AccessLevel) => {
    if (next === 'full') setConfirming(true);
    else void save(next);
  };
  const help =
    level !== 'off' && !enabledLocally
      ? `${ACCESS_COPY.help[level]} ${ACCESS_COPY.notEnabledLocally}`
      : ACCESS_COPY.help[level];
  return (
    <div data-access-row className="flex flex-col gap-1 px-4 pb-3">
      <div className="flex flex-col gap-1.5 rounded-[10px] bg-background/40 px-3 py-2.5 sm:flex-row sm:items-start sm:gap-4 dark:bg-background/25">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-medium">{ACCESS_COPY.rowLabel}</span>
          <span className="text-sm text-muted-foreground">{help}</span>
          {level === 'full' && (
            <span className="text-sm text-muted-foreground">{ACCESS_COPY.boundary}</span>
          )}
        </div>
        <QuietSelect
          label={`Access for ${worker.name}`}
          value={level}
          options={ACCESS_OPTIONS}
          onChange={choose}
          disabled={!!action.pending}
          className="-ml-2 shrink-0 self-start sm:ml-0"
        />
      </div>
      <InlineError message={action.error} />
      <AlertDialog
        open={confirming}
        onOpenChange={(open) => {
          if (!open) setConfirming(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {ACCESS_COPY.confirmTitle(worker.name || 'this computer')}
            </AlertDialogTitle>
            <AlertDialogDescription>{ACCESS_COPY.confirmBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{ACCESS_COPY.confirmCancel}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirming(false);
                void save('full');
              }}
            >
              {ACCESS_COPY.confirmAction}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function EnrollmentAccess({
  value,
  onChange,
}: {
  value: AccessLevel;
  onChange: (level: AccessLevel) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const options = ACCESS_OPTIONS;
  return (
    <div className="flex flex-col gap-1">
      <Card
        variant="muted"
        size="none"
        className="gap-1.5 px-4 py-3 sm:flex-row sm:items-start sm:gap-4"
      >
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base">Run any command here</span>
          <span className="text-sm text-muted-foreground">
            {ACCESS_COPY.help[value]}
            {value !== 'off' ? ' The computer’s own setup must also turn it on.' : ''}
          </span>
        </div>
        <QuietSelect
          label="Access on this computer"
          value={value}
          options={options}
          onChange={(next) => {
            if (next === 'full') setConfirming(true);
            else onChange(next);
          }}
          className="-ml-2 shrink-0 self-start sm:ml-0"
        />
      </Card>
      <AlertDialog
        open={confirming}
        onOpenChange={(open) => {
          if (!open) setConfirming(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ACCESS_COPY.confirmTitle('this computer')}</AlertDialogTitle>
            <AlertDialogDescription>{ACCESS_COPY.confirmBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{ACCESS_COPY.confirmCancel}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirming(false);
                onChange('full');
              }}
            >
              {ACCESS_COPY.confirmAction}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
