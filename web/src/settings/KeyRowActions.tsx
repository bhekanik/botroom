import { destructiveButton, primaryButton, quietButton } from '@/forms';

export function KeyRowActions({
  saved,
  busy,
  addLabel,
  canAdd,
  onEdit,
  onRemove,
}: {
  saved: boolean;
  busy: boolean;
  addLabel: string;
  canAdd: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  if (!saved)
    return (
      <button type="button" className={primaryButton} disabled={busy || !canAdd} onClick={onEdit}>
        {addLabel}
      </button>
    );
  return (
    <>
      <button type="button" className={quietButton} disabled={busy} onClick={onEdit}>
        Replace
      </button>
      <button type="button" className={destructiveButton} disabled={busy} onClick={onRemove}>
        Remove
      </button>
    </>
  );
}
