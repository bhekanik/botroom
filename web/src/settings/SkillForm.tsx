import type { UserSkill } from '@/data';
import { SubPageHeader } from '@/forms';
import { SkillEditor } from './SkillEditor';
import { ImportStep } from './SkillImportStep';
import type { SkillTarget } from './skill-target';
import { useSkillDraft } from './use-skill-draft';
import { useSkillWriter } from './use-skill-writer';

export function SkillForm({
  existing,
  importing = false,
  onBack,
  onOpen,
  onReload,
}: {
  existing?: UserSkill;
  importing?: boolean;
  onBack: () => void;
  onOpen: (target: SkillTarget) => void;
  onReload?: () => void;
}) {
  const draft = useSkillDraft(existing);
  const writer = useSkillWriter(existing?.revision ?? 0);
  const waitingForImport = importing && !draft.read && !draft.bundle;
  const title = existing ? existing.name : importing ? 'Import a skill' : 'New skill';
  return (
    <div className="flex flex-col gap-6">
      <SubPageHeader title={title} backLabel="Skills" onBack={onBack} />
      {waitingForImport ? (
        <ImportStep onRead={draft.loadParsed} onImported={draft.loadImport} />
      ) : (
        <SkillEditor
          existing={existing}
          draft={draft}
          writer={writer}
          onBack={onBack}
          onOpen={onOpen}
          onReload={onReload}
        />
      )}
    </div>
  );
}
