import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Upload } from 'lucide-react';
import {
  setMySkillState,
  newSkillActionId as newActionId,
  userSkillQuery,
  userSkillsKey,
  userSkillsQuery,
  type UserSkillSummary,
} from '@/data';
import { useToast } from '@/components';
import { useWorkspace } from '@/workspace-context';
import {
  Group,
  Help,
  InlineError,
  LinkRow,
  Row,
  SubPageHeader,
  groupAction,
  quietButton,
} from '@/forms';
import { useAction } from '@/forms';
import { type SkillTarget } from './skill-target';
import { SkillForm } from './SkillForm';
export { type SkillTarget } from './skill-target';

function summaryLine(skill: UserSkillSummary, botCount: number) {
  const where =
    skill.state !== 'active'
      ? 'Off'
      : skill.scope.all
        ? Object.values(skill.scope.bots).some((on) => !on)
          ? 'On, except some bots'
          : 'On for every bot'
        : `On for ${Object.values(skill.scope.bots).filter(Boolean).length} of ${botCount} bots`;
  const count = skill.files.length + skill.bundle.files;
  const files = count ? ` · ${count.toLocaleString()} ${count === 1 ? 'file' : 'files'}` : '';
  return `${where} · v${skill.version}${files}`;
}

export function YourSkillsGroup({ onOpen }: { onOpen: (target: SkillTarget) => void }) {
  const query = useQuery(userSkillsQuery);
  const client = useQueryClient();
  const toast = useToast();
  const { state } = useWorkspace();
  const action = useAction();
  const skills = query.data?.skills ?? [];
  const live = skills.filter((s) => s.state !== 'archived'),
    deleted = skills.filter((s) => s.state === 'archived');

  const restore = (skill: UserSkillSummary) =>
    action.run(`restore:${skill.id}`, async () => {
      await setMySkillState(skill.id, {
        expectedRevision: skill.revision,
        actionId: newActionId(),
        action: 'restore',
      });
      await client.invalidateQueries({ queryKey: userSkillsKey });
      toast.show(`${skill.name} restored`);
    });

  return (
    <div className="flex flex-col gap-4">
      <Group
        title="Your skills"
        action={
          <span className="flex items-center gap-1">
            <button
              type="button"
              className={groupAction}
              onClick={() => onOpen({ kind: 'import' })}
            >
              <Upload aria-hidden className="size-3.5" strokeWidth={1.75} />
              Import
            </button>
            <button type="button" className={groupAction} onClick={() => onOpen({ kind: 'new' })}>
              <Plus aria-hidden className="size-3.5" strokeWidth={2} />
              New skill
            </button>
          </span>
        }
      >
        {query.isPending && (
          <Row label={<span className="text-muted-foreground">Loading your skills…</span>} />
        )}
        {query.isError && (
          <Row label="Couldn’t load your skills" help={query.error.message}>
            <button type="button" className={quietButton} onClick={() => void query.refetch()}>
              Try again
            </button>
          </Row>
        )}
        {query.isSuccess && !live.length && (
          <div className="flex flex-col gap-1 px-4 py-4">
            <p className="text-base">No skills of your own yet</p>
            <p className="text-sm text-muted-foreground">
              Write one, or import a SKILL.md you already use. Your bots load it when it fits the
              task.
            </p>
          </div>
        )}
        {live.map((skill) => (
          <LinkRow
            key={skill.id}
            label={skill.name}
            help={<span className="line-clamp-1">{summaryLine(skill, state.bots.length)}</span>}
            onClick={() => onOpen({ kind: 'edit', id: skill.id })}
          />
        ))}
      </Group>
      <InlineError message={action.error} />
      {deleted.length > 0 && (
        <Group title="Deleted skills">
          {deleted.map((skill) => (
            <Row
              key={skill.id}
              label={<span className="text-muted-foreground">{skill.name}</span>}
              help="Kept for restoring. Bots no longer load it."
            >
              <button
                type="button"
                className={quietButton}
                disabled={!!action.pending}
                onClick={() => void restore(skill)}
              >
                Restore
              </button>
            </Row>
          ))}
        </Group>
      )}
    </div>
  );
}

export function SkillPage({
  target,
  onBack,
  onOpen,
}: {
  target: SkillTarget;
  onBack: () => void;
  onOpen: (target: SkillTarget) => void;
}) {
  const edit = target.kind === 'edit' ? target.id : null;
  const query = useQuery({ ...userSkillQuery(edit ?? ''), enabled: edit !== null });
  const [generation, setGeneration] = useState(0);
  if (edit !== null) {
    if (query.isPending)
      return (
        <div className="flex flex-col gap-6">
          <SubPageHeader title="Skill" backLabel="Skills" onBack={onBack} />
          <Help>Loading…</Help>
        </div>
      );
    if (!query.data)
      return (
        <div className="flex flex-col gap-6">
          <SubPageHeader title="Skill" backLabel="Skills" onBack={onBack} />
          <InlineError message={query.error?.message ?? 'Couldn’t load this skill.'} />
          <div>
            <button type="button" className={quietButton} onClick={() => void query.refetch()}>
              Try again
            </button>
          </div>
        </div>
      );
    return (
      <SkillForm
        key={`${edit}:${generation}`}
        existing={query.data}
        onBack={onBack}
        onOpen={onOpen}
        onReload={() => {
          void query.refetch().then(() => setGeneration((g) => g + 1));
        }}
      />
    );
  }
  return (
    <SkillForm
      key={target.kind}
      importing={target.kind === 'import'}
      onBack={onBack}
      onOpen={onOpen}
    />
  );
}
