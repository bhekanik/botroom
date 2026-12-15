import {
  createMySkill,
  updateMySkill,
  type ImportPreview,
  type UserSkill,
  type UserSkillSummary,
} from '@/data';
import type { SkillTarget } from './skill-target';
import type { SkillDraft } from './use-skill-draft';
import type { SkillWriter } from './use-skill-writer';

type Save = { writer: SkillWriter; draft: SkillDraft; onOpen: (target: SkillTarget) => void };

export function skillSave({ existing, ...save }: Save & { existing: UserSkill | undefined }) {
  const { writer, draft } = save;
  return () =>
    writer.action.run('save', async () => {
      const { bundle, target } = draft;
      if (bundle && target) await updateFromImport(save, bundle, target);
      else if (bundle) await createFromImport(save, bundle);
      else if (existing) await updateExisting(save, existing);
      else await createNew(save);
    });
}

const payloadOf = ({ name, description, body, files }: SkillDraft) => ({
  name: name.trim(),
  description: description.trim(),
  body,
  files,
});

async function updateFromImport(
  { writer, draft, onOpen }: Save,
  bundle: ImportPreview,
  target: UserSkillSummary,
) {
  const { name, description, body } = payloadOf(draft);
  await updateMySkill(target.id, {
    expectedRevision: target.revision,
    actionId: writer.actionId(
      `import:${target.revision}:${JSON.stringify([bundle.importId, name, description, body])}`,
    ),
    importId: bundle.importId,
    name,
    description,
    body,
  }).catch(writer.fail);
  await writer.refresh();
  writer.toast.show(
    target.state === 'archived' ? `${target.name} restored and updated` : `${target.name} updated`,
  );
  onOpen({ kind: 'edit', id: target.id });
}

async function createFromImport({ writer, draft, onOpen }: Save, bundle: ImportPreview) {
  const { name, description, body } = payloadOf(draft);
  const fields = { name, description, body, importId: bundle.importId };
  const made = await createMySkill({
    actionId: writer.actionId(JSON.stringify(fields)),
    ...fields,
    source: 'imported',
  }).catch(writer.fail);
  await writer.refresh();
  onOpen({ kind: 'edit', id: made.id });
}

async function updateExisting({ writer, draft }: Save, existing: UserSkill) {
  const payload = payloadOf(draft);
  const from = writer.openedAt.current;
  const saved = await updateMySkill(existing.id, {
    expectedRevision: from,
    actionId: writer.actionId(JSON.stringify([from, payload])),
    ...payload,
  }).catch(writer.fail);
  writer.advance(from, saved);
  await writer.refresh();
  writer.toast.show('Skill saved');
}

async function createNew({ writer, draft, onOpen }: Save) {
  const payload = payloadOf(draft);
  const { read } = draft;
  const made = await createMySkill({
    actionId: writer.actionId(JSON.stringify(payload)),
    ...payload,
    ...(read ? { metadata: read.metadata } : {}),
    source: read ? 'imported' : 'created',
  }).catch(writer.fail);
  await writer.refresh();
  onOpen({ kind: 'edit', id: made.id });
}
