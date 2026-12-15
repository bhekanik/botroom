import type { ReactNode } from 'react';
import type { CardRef } from '@/transcript';
import type { WorkspaceState } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { AboutYouRecord } from './AboutYouRecord';
import { ApprovalCard, PolicyCardView, PreferenceRecord } from './ApprovalCards';
import { ConstraintProposalCard } from './ConstraintProposalCard';
import { CredentialCard } from './CredentialCard';
import { IntentCard, SetupCard } from './QuestionCards';
import { SkillProposalCard } from './SkillProposalCard';
import { ReminderCard, ScheduleChangeCard, SettingCardView } from './ScheduleCards';
import { SettingChangeCard } from './SettingChangeCard';
import { ScheduleCard } from './ScheduleProposalCard';

type View = (state: WorkspaceState, id: string | number | null) => ReactNode;

function shown<T>(row: T | null | undefined, view: (row: T) => ReactNode): ReactNode {
  return row ? view(row) : null;
}

const VIEWS: Record<CardRef['kind'], View> = {
  setup: (state) => shown(state.onboarding, (setup) => <SetupCard setup={setup} />),
  approval: (state, id) =>
    shown(
      state.approvals.find((x) => x.id === id),
      (approval) => <ApprovalCard approval={approval} />,
    ),
  policy: (state, id) =>
    shown(
      state.policyCards.find((x) => x.id === id),
      (card) => <PolicyCardView card={card} />,
    ),
  preference: (state, id) =>
    shown(
      state.preferenceAudit.find((x) => x.id === id),
      (row) => <PreferenceRecord row={row} />,
    ),
  intent: (state, id) =>
    shown(
      state.intentQuestions.find((x) => x.id === id),
      (card) => <IntentCard card={card} />,
    ),
  credential: (state, id) =>
    shown(
      state.credentialRequests.find((x) => x.id === id),
      (request) => <CredentialCard request={request} />,
    ),
  setting: (state, id) =>
    shown(
      state.settingCards.find((x) => x.id === id),
      (card) =>
        card.setting === 'change' ? (
          <SettingChangeCard card={card} />
        ) : (
          <SettingCardView card={card} />
        ),
    ),
  skill: (state, id) =>
    shown(
      state.skillProposals.find((x) => x.id === id),
      (proposal) => <SkillProposalCard proposal={proposal} />,
    ),
  constraint: (state, id) =>
    shown(
      state.constraintProposals.find((x) => x.id === id),
      (proposal) => <ConstraintProposalCard proposal={proposal} />,
    ),
  schedule: (state, id) =>
    shown(
      state.scheduleProposals.find((x) => x.id === id),
      (proposal) => <ScheduleCard proposal={proposal} />,
    ),
  scheduleChange: (state, id) =>
    shown(
      state.scheduleChanges.find((x) => x.id === id),
      (proposal) => <ScheduleChangeCard proposal={proposal} />,
    ),
  reminder: (state, id) =>
    shown(
      state.reminderRequests.find((x) => x.runId === id),
      (request) => (request.schedule ? <ReminderCard request={request} /> : null),
    ),
  aboutYou: (state, id) =>
    shown(
      state.aboutYou?.saved.find((x) => x.id === id),
      (entry) => <AboutYouRecord entry={entry} />,
    ),
};

export function CardView({ card }: { card: CardRef }) {
  const { state } = useWorkspace();
  return VIEWS[card.kind](state, 'id' in card ? card.id : null);
}
