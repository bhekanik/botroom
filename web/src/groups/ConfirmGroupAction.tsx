import { useState } from 'react';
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

export type GroupConfirm =
  | { kind: 'person'; key: string; name: string }
  | { kind: 'bot'; id: string; name: string }
  | { kind: 'leave' };

function confirmCopy(ask: GroupConfirm, group: string, owner: boolean, alone: boolean) {
  if (ask.kind === 'person')
    return {
      title: `Remove ${ask.name} from ${group}?`,
      body: `${ask.name} can't open this group or its history any more, and anything they asked a bot here stops. Their earlier messages stay for everyone else.`,
      keep: 'Keep',
      go: 'Remove',
    };
  if (ask.kind === 'bot')
    return {
      title: `Remove ${ask.name} from ${group}?`,
      body: `${ask.name} stops answering here, and anything it's working on in this group stops. Its own chats aren't affected.`,
      keep: 'Keep',
      go: 'Remove',
    };
  return {
    title: `Leave ${group}?`,
    body:
      owner && alone
        ? `You're the only person here, so the group closes. Anything you asked a bot here stops.`
        : owner
          ? `Whoever has been here longest becomes the owner. You'll lose access unless they add you back, and anything you asked a bot here stops.`
          : `You'll lose access unless the owner adds you back. Anything you asked a bot here stops.`,
    keep: 'Stay',
    go: 'Leave group',
  };
}

export function ConfirmGroupAction({
  ask,
  group,
  owner,
  alone,
  busy = false,
  problem = '',
  onCancel,
  onConfirm,
}: {
  ask: GroupConfirm | null;
  group: string;
  owner: boolean;
  alone: boolean;
  busy?: boolean;
  problem?: string;
  onCancel: () => void;
  onConfirm: (ask: GroupConfirm) => void;
}) {
  const [last, setLast] = useState(ask);
  if (ask && ask !== last) setLast(ask);
  const shown = ask ?? last;
  const copy = shown ? confirmCopy(shown, group, owner, alone) : null;
  return (
    <AlertDialog
      open={ask !== null}
      onOpenChange={(open) => {
        if (!open && !busy) onCancel();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{copy?.title}</AlertDialogTitle>
          <AlertDialogDescription>{copy?.body}</AlertDialogDescription>
        </AlertDialogHeader>
        {problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{copy?.keep}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={busy}
            onClick={(event) => {
              event.preventDefault();
              if (ask && !busy) onConfirm(ask);
            }}
          >
            {busy ? 'Working…' : copy?.go}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
