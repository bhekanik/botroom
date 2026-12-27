import type { ReactNode } from 'react';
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
import { Problem } from '@/forms';
import { useBusyAction as useAction } from '@/forms';

export function Confirm({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  workingLabel = 'Working…',
  workingDetail,
  destructive = true,
  onConfirm,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  workingLabel?: string;
  workingDetail?: string;
  destructive?: boolean;
  onConfirm: () => Promise<unknown>;
  children?: ReactNode;
}) {
  const action = useAction();
  const confirm = async () => {
    let ok = false;
    await action.run(async () => {
      await onConfirm();
      ok = true;
    });
    if (ok) onOpenChange(false);
  };
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!action.busy) {
          action.setProblem('');
          onOpenChange(next);
        }
      }}
    >
      <AlertDialogContent className="sm:max-w-[420px]">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-lg font-semibold">{title}</AlertDialogTitle>
          <AlertDialogDescription className="text-sm text-muted-foreground">
            {description}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        {action.busy && workingDetail && (
          <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
            {workingDetail}
          </p>
        )}
        <Problem>{action.problem}</Problem>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={action.busy}>Cancel</AlertDialogCancel>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            disabled={action.busy}
            onClick={() => void confirm()}
          >
            {action.busy ? workingLabel : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
