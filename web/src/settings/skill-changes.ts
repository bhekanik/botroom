import {
  newSkillActionId as newActionId,
  setMySkillScope,
  setMySkillState,
  updateMySkill,
  type UserSkill,
} from '@/data';
import type { SkillWriter } from './use-skill-writer';

export function skillChanges({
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
  const { toast, action, actionId, refresh, fail, advance } = writer;
  const offerUndo = () => {
    const restoreId = newActionId();
    const restore = (): void =>
      void setMySkillState(existing.id, {
        expectedRevision: existing.revision + 1,
        actionId: restoreId,
        action: 'restore',
      })
        .then(refresh)
        .catch(() => toast.show('Couldn’t restore it.', { label: 'Try again', run: restore }));
    toast.show(`${existing.name} deleted`, { label: 'Undo', run: restore });
  };
  const change = (kind: 'enable' | 'disable' | 'archive') =>
    action.run(kind, async () => {
      const saved = await setMySkillState(existing.id, {
        expectedRevision: existing.revision,
        actionId: actionId(`${kind}:${existing.revision}`),
        action: kind,
      }).catch(fail);
      advance(existing.revision, saved);
      await refresh();
      if (kind === 'archive') {
        onBack();
        offerUndo();
      }
    });
  const restoreVersion = (n: number) =>
    action.run(`version:${n}`, async () => {
      await updateMySkill(existing.id, {
        expectedRevision: existing.revision,
        actionId: actionId(`restore:${existing.revision}:${n}`),
        restoreVersion: n,
      }).catch(fail);
      await refresh();
      onReload?.();
      toast.show(`Restored version ${n}`);
    });
  const choose = (bots: Record<string, boolean | null>, all?: boolean) =>
    action.run('scope', async () => {
      const saved = await setMySkillScope(existing.id, {
        expectedRevision: existing.revision,
        actionId: actionId(`scope:${existing.revision}:${JSON.stringify([bots, all])}`),
        ...(all === undefined ? {} : { all }),
        bots,
      }).catch(fail);
      advance(existing.revision, saved);
      await refresh();
    });
  return { change, restoreVersion, choose };
}
