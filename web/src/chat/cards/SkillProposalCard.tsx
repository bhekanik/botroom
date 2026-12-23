import { useMemo, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { approveSkillDraft, rejectSkillDraft, shortTime, drafts, type SkillProposal } from '@/data';
import { useSettingsNavigation } from '@/routes';
import { useWorkspace } from '@/workspace-context';
import { CardRecord, DecisionCard, useDecision } from '@/decision-cards';
import { SkillDraftDiff } from './SkillDraftDiff';
import { SkillDraftFields } from './SkillDraftFields';
import { changedFields, completeEdit, initialEdit, typedEdit, type Edit } from './skill-edit';
import { SkillScopePicker } from './SkillScopePicker';
import { Button } from '@/components/ui/button';

function skillOutcome(proposal: SkillProposal) {
  if (proposal.status === 'approved')
    return {
      verb: proposal.updates ? 'Skill updated' : 'Skill saved',
      tone: 'done' as const,
      detail: 'It is yours, and it’s in Settings → Tools → Skills.',
    };
  if (proposal.status === 'expired')
    return {
      verb: 'Skill draft lapsed',
      tone: 'declined' as const,
      detail: 'Nothing was saved. Ask the bot to draft it again.',
    };
  return { verb: 'Skill draft dismissed', tone: 'declined' as const, detail: 'Nothing was saved.' };
}

function draftHeading(proposal: SkillProposal, botName: string | undefined) {
  const drafted = proposal.updates ? 'a change to a skill' : 'a skill';
  return {
    eyebrow: `${botName ?? 'Your bot'} drafted ${drafted}`,
    title: proposal.updates
      ? 'Review this change before it’s saved'
      : 'Review this skill before it’s saved',
  };
}

function useSkillDraft(proposal: SkillProposal) {
  const key = `skill:${proposal.id}`;
  const decision = useDecision(`skill-${proposal.id}`);
  const client = useQueryClient();
  useSyncExternalStore(drafts.subscribe, drafts.snapshot);
  const saved = useMemo(() => initialEdit(proposal), [proposal]);
  const edit: Edit = { ...saved, ...typedEdit(key) };
  const change = (patch: Partial<Edit>) =>
    drafts.set(key, JSON.stringify({ ...typedEdit(key), ...patch }));
  const valid = completeEdit(edit);
  const approve = () => {
    if (!valid) {
      decision.setProblem('A skill needs a name, a description and instructions.');
      return;
    }
    const changed = changedFields(edit, saved);
    void decision.run(async () => {
      await approveSkillDraft(proposal.id, {
        chatId: proposal.chatId,
        ...(Object.keys(changed).length ? { edit: changed } : {}),
      });
      drafts.delete(key);
      await client.invalidateQueries({ queryKey: ['user-skills'] });
    }, 'Skill saved');
  };
  const dismiss = () =>
    void decision.run(async () => {
      await rejectSkillDraft(proposal.id, proposal.chatId);
      drafts.delete(key);
    }, 'Dismissed');
  return { decision, edit, change, valid, approve, dismiss };
}

export function SkillProposalCard({ proposal }: { proposal: SkillProposal }) {
  const { state, bot } = useWorkspace();
  const settings = useSettingsNavigation();
  const { decision, edit, change, valid, approve, dismiss } = useSkillDraft(proposal);
  const id = `skill-${proposal.id}`;
  const time = shortTime(proposal.created, state.settings.timezone);

  if (proposal.status !== 'pending')
    return (
      <CardRecord
        id={id}
        what={proposal.name}
        time={time}
        {...skillOutcome(proposal)}
        after={
          proposal.status === 'approved' ? (
            <Button
              onClick={() => settings.open('skills')}
              variant="link"
              className="text-sm text-muted-foreground font-normal"
            >
              Open Skills
            </Button>
          ) : undefined
        }
      />
    );

  return (
    <DecisionCard
      id={id}
      botId={bot?.id ?? proposal.botId}
      form
      onSubmit={approve}
      {...draftHeading(proposal, bot?.name)}
      time={time}
      problem={decision.problem}
      actions={[
        { label: 'Dismiss', tone: 'secondary', disabled: decision.busy, onClick: dismiss },
        {
          label: 'Save skill',
          tone: 'primary',
          type: 'submit',
          disabled: decision.busy || !valid,
          onClick: approve,
        },
      ]}
    >
      <p className="text-sm">
        Nothing is saved or active until you approve. You can change anything first. Bots read a
        skill as guidance and it can’t give them tools or permissions.
      </p>
      {proposal.updates && <SkillDraftDiff before={proposal.updates} after={edit} />}
      <SkillDraftFields id={id} edit={edit} onChange={change} />
      {!proposal.updates && (
        <SkillScopePicker scope={edit.scope} onChange={(scope) => change({ scope })} />
      )}
    </DecisionCard>
  );
}
