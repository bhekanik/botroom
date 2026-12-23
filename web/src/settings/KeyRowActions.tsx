import { Button } from '@/components/ui/button';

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
      <Button disabled={busy || !canAdd} onClick={onEdit}>
        {addLabel}
      </Button>
    );
  return (
    <>
      <Button variant="outline" disabled={busy} onClick={onEdit}>
        Replace
      </Button>
      <Button variant="destructive" disabled={busy} onClick={onRemove}>
        Remove
      </Button>
    </>
  );
}
