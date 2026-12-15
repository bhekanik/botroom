import type { UserSkillSummary } from '@/data';
import { quietButton } from '@/forms';
import type { SkillDraft } from './use-skill-draft';

const noticeClass = 'rounded-[14px] bg-muted/55 px-4 py-3 text-sm dark:bg-muted/60';

export function ImportWarnings({ draft }: { draft: SkillDraft }) {
  const source = draft.read ?? draft.bundle;
  const left = draft.bundle ? [] : draft.skipped;
  if (!source || (!source.warnings.length && !left.length)) return null;
  return (
    <div className={`flex flex-col gap-1 ${noticeClass}`} role="status">
      {source.warnings.map((w) => (
        <p key={w}>{w}</p>
      ))}
      {left.length > 0 && (
        <p className="text-muted-foreground">
          Not imported: {left.map((s) => `${s.path} (${s.reason})`).join(', ')}
        </p>
      )}
    </div>
  );
}

export function ExistingNameNotice({ target }: { target: UserSkillSummary }) {
  return (
    <div className={noticeClass} role="status">
      {target.state === 'archived'
        ? `You deleted a skill called ${target.name}. Restore and update it with this import, and earlier versions stay in its history.`
        : `You already have a skill called ${target.name}. Update it with this import and earlier versions stay in its history.`}
    </div>
  );
}

export function StaleNotice({ onReload }: { onReload?: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-center gap-3 rounded-[14px] bg-destructive/10 px-4 py-3 text-sm text-destructive"
    >
      <span className="flex-1">
        This skill changed somewhere else. Reload to see the latest; your unsaved edits will be
        dropped.
      </span>
      <button type="button" className={quietButton} onClick={() => onReload?.()}>
        Reload
      </button>
    </div>
  );
}
