import type { UserSkill } from '@/data';
import { InlineError, ghostButton, primaryButton } from '@/forms';
import { ExistingControls } from './SkillExistingControls';
import { SkillFields } from './SkillFields';
import { SkillFileTree, SkillMetadata } from './SkillFileTree';
import { ExistingNameNotice, ImportWarnings, StaleNotice } from './SkillNotices';
import { SupportFiles } from './SkillSupportFiles';
import type { SkillTarget } from './skill-target';
import { skillChanges } from './skill-changes';
import type { SkillDraft } from './use-skill-draft';
import { skillSave } from './skill-save';
import type { SkillWriter } from './use-skill-writer';

export function SkillEditor({
  existing,
  draft,
  writer,
  onBack,
  onOpen,
  onReload,
}: {
  existing: UserSkill | undefined;
  draft: SkillDraft;
  writer: SkillWriter;
  onBack: () => void;
  onOpen: (target: SkillTarget) => void;
  onReload?: () => void;
}) {
  const save = skillSave({ existing, writer, draft, onOpen });
  const { stale, action } = writer;
  const busy = !!action.pending;
  return (
    <>
      <ImportWarnings draft={draft} />
      <SkillFields existing={existing} draft={draft} />
      <BundledFiles existing={existing} draft={draft} />
      {!draft.bundle && (
        <SupportFiles
          files={draft.files}
          onChange={draft.setFiles}
          onProblem={draft.setProblem}
          onSkipped={draft.setSkipped}
          disabled={busy}
        />
      )}
      <SkillMetadata
        metadata={draft.bundle?.metadata ?? draft.read?.metadata ?? existing?.metadata ?? {}}
      />
      <InlineError message={stale ? null : (action.error ?? draft.problem)} />
      {draft.target && <ExistingNameNotice target={draft.target} />}
      {stale && <StaleNotice onReload={onReload} />}
      <div className="flex items-center justify-end gap-2">
        <button type="button" className={ghostButton} onClick={onBack}>
          Cancel
        </button>
        <button
          type="button"
          className={primaryButton}
          disabled={busy || !draft.valid || !draft.changed || stale || draft.checkingTarget}
          onClick={() => void save()}
        >
          {saveLabel(existing, draft.target)}
        </button>
      </div>
      {existing && (
        <ManageSkill existing={existing} writer={writer} onBack={onBack} onReload={onReload} />
      )}
    </>
  );
}

function BundledFiles({ existing, draft }: { existing: UserSkill | undefined; draft: SkillDraft }) {
  if (draft.bundle) return <SkillFileTree files={draft.bundle.files} skipped={draft.skipped} />;
  if (!existing?.bundleFiles.length) return null;
  return <SkillFileTree files={existing.bundleFiles} />;
}

function ManageSkill({
  existing,
  writer,
  onBack,
  onReload,
}: {
  existing: UserSkill;
  writer: SkillWriter;
  onBack: () => void;
  onReload?: () => void;
}) {
  const { change, choose, restoreVersion } = skillChanges({
    existing,
    writer,
    onBack,
    onReload,
  });
  return (
    <ExistingControls
      skill={existing}
      busy={!!writer.action.pending}
      onState={change}
      onChoose={choose}
      onVersion={restoreVersion}
    />
  );
}

function saveLabel(existing: UserSkill | undefined, target: SkillDraft['target']) {
  if (existing) return 'Save changes';
  if (!target) return 'Add skill';
  return target.state === 'archived'
    ? 'Restore and update'
    : `Update ${target.name} to this version`;
}
