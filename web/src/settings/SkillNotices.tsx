import type { UserSkillSummary } from '@/data';
import type { SkillDraft } from './use-skill-draft';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/alert';

export function ImportWarnings({ draft }: { draft: SkillDraft }) {
  const source = draft.read ?? draft.bundle;
  const left = draft.bundle ? [] : draft.skipped;
  if (!source || (!source.warnings.length && !left.length)) return null;
  return (
    <Alert role="status" className="px-4 py-3">
      {source.warnings.map((w) => (
        <p key={w}>{w}</p>
      ))}
      {left.length > 0 && (
        <p className="text-muted-foreground">
          Not imported: {left.map((s) => `${s.path} (${s.reason})`).join(', ')}
        </p>
      )}
    </Alert>
  );
}

export function ExistingNameNotice({ target }: { target: UserSkillSummary }) {
  return (
    <Alert role="status" className="px-4 py-3">
      {target.state === 'archived'
        ? `You deleted a skill called ${target.name}. Restore and update it with this import, and earlier versions stay in its history.`
        : `You already have a skill called ${target.name}. Update it with this import and earlier versions stay in its history.`}
    </Alert>
  );
}

export function StaleNotice({ onReload }: { onReload?: () => void }) {
  return (
    <Alert
      variant="destructive"
      className="flex items-center gap-3 border-destructive/30 bg-destructive/10 px-4 py-3"
    >
      <span className="flex-1">
        This skill changed somewhere else. Reload to see the latest; your unsaved edits will be
        dropped.
      </span>
      <Button variant="outline" onClick={() => onReload?.()}>
        Reload
      </Button>
    </Alert>
  );
}
