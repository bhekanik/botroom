import { Button } from '@/components/ui/button';

type FooterProps = {
  editing: boolean;
  removed: boolean;
  mayEdit: boolean;
  mayDelete: boolean;
  saving: boolean;
  deleting: boolean;
  ready: boolean;
  unchanged: boolean;
  hasTask: boolean;
  previewed: boolean;
  onDelete: () => void;
  onCancel: () => void;
};

function saveBlocker({ hasTask, unchanged, ready, previewed }: FooterProps): string | null {
  if (!hasTask) return 'Add a task to save.';
  if (unchanged) return 'No changes yet.';
  if (ready) return null;
  return previewed ? 'Fix the schedule above to save.' : 'Wait for the next runs to show.';
}

function saveLabel({ saving, editing, removed }: FooterProps): string {
  if (saving) return 'Saving…';
  if (editing) return 'Save';
  return removed ? 'Create as new schedule' : 'Create schedule';
}

export function ScheduleFooter(props: FooterProps) {
  const { mayEdit, mayDelete, deleting, saving, ready, unchanged, removed } = props;
  const busy = saving || deleting;
  const blocker = busy || !mayEdit ? null : saveBlocker(props);
  return (
    <>
      {mayDelete && (
        <Button
          type="button"
          variant="ghost"
          className="mr-auto text-destructive hover:text-destructive"
          onClick={props.onDelete}
          disabled={busy}
        >
          {deleting ? 'Deleting…' : 'Delete'}
        </Button>
      )}
      <Button type="button" variant="ghost" onClick={props.onCancel} disabled={busy}>
        {removed ? 'Close' : 'Cancel'}
      </Button>
      {blocker && <span className="self-center text-sm text-muted-foreground">{blocker}</span>}
      {mayEdit && (
        <Button type="submit" disabled={!ready || busy || unchanged}>
          {saveLabel(props)}
        </Button>
      )}
    </>
  );
}
