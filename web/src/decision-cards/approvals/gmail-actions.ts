import type { CardAction } from '../card-shortcuts';
import type { GmailDraftReview } from './gmail-draft';
import type { EmailRevision } from './use-email-revision';

export function gmailActions({
  revision,
  requested,
  edited,
  asking,
  busy,
  disabled,
  onRetry,
  onDismissRevision,
  onAnswer,
  onEdit,
  onCancelEdit,
}: {
  revision: EmailRevision | null;
  requested: boolean;
  edited: GmailDraftReview | null;
  asking: boolean;
  busy: boolean;
  disabled: boolean;
  onRetry: (note: string) => void;
  onDismissRevision: () => void;
  onAnswer: (choice: 'allow' | 'deny') => void;
  onEdit: () => void;
  onCancelEdit: () => void;
}): CardAction[] {
  if (requested) return [];
  if (revision)
    return [
      {
        label: 'Dismiss',
        tone: 'secondary',
        disabled: busy,
        onClick: onDismissRevision,
      },
      {
        label: 'Retry request',
        tone: 'primary',
        disabled: busy,
        onClick: () => onRetry(revision.note),
      },
    ];
  const send = (blocked: boolean): CardAction => ({
    label: 'Send',
    tone: 'primary',
    disabled: disabled || blocked,
    onClick: () => onAnswer('allow'),
  });
  if (edited)
    return [
      { label: 'Cancel edit', tone: 'secondary', disabled, onClick: onCancelEdit },
      send(edited.invalid),
    ];
  return [
    { label: 'Don’t send', tone: 'destructive', disabled, onClick: () => onAnswer('deny') },
    { label: 'Edit', tone: 'secondary', disabled, onClick: onEdit },
    send(asking),
  ];
}
