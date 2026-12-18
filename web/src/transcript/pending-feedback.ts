import type { Chat, WorkspaceState } from '@/data';
import { askWords } from '../../../contracts/display/waiting-words.ts';

export type PendingFeedback = {
  target: string;
  chatId: string;
  count: number;
  actionLabel: string;
  passive?: boolean;
};

export type PendingFeedbackState = Pick<
  WorkspaceState,
  | 'chats'
  | 'settingCards'
  | 'credentialRequests'
  | 'intentQuestions'
  | 'approvals'
  | 'policyCards'
  | 'scheduleProposals'
> &
  Partial<
    Pick<
      WorkspaceState,
      'skillProposals' | 'constraintProposals' | 'scheduleChanges' | 'attention' | 'userRequests'
    >
  >;

export type PendingStatus = {
  label: string;
  active: false;
  elapsed: '';
  pending?: PendingFeedback;
};

export type LedgerRequestEntry = {
  id: string;
  kind: string;
  title: string;
  status: string;
};

export function ledgerRequests(value: unknown): LedgerRequestEntry[] {
  if (!value || typeof value !== 'object' || !('requests' in value)) return [];
  const raw = (value as { requests?: unknown }).requests;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is LedgerRequestEntry =>
      !!item &&
      typeof item === 'object' &&
      typeof (item as { id?: unknown }).id === 'string' &&
      typeof (item as { status?: unknown }).status === 'string',
  );
}

function settingChangeTitle(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object' || !('change' in payload)) return null;
  const change = (payload as { change?: unknown }).change;
  if (!change || typeof change !== 'object' || !('title' in change)) return null;
  const title = (change as { title?: unknown }).title;
  return typeof title === 'string' ? title : null;
}

export function shortSummary(text: string | null | undefined, max = 68): string {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= max) return clean;
  const slice = clean.slice(0, max - 1);
  const boundary = slice.lastIndexOf(' ');
  const trimmed = (boundary > Math.floor(max / 2) ? slice.slice(0, boundary) : slice)
    .replace(/[,:;.\-\u2014]+$/, '')
    .trimEnd();
  return `${trimmed}…`;
}

export function questionSummary(text: string | null | undefined, max = 68): string {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const question = clean.match(/[^.!?]*\?/)?.[0]?.trim();
  return shortSummary(question || clean, max);
}

export function isLivePolicy(card: WorkspaceState['policyCards'][number], now: number): boolean {
  return card.status === 'pending' && (!card.deadline || card.deadline > now);
}

function knownSettledTargets(
  state: PendingFeedbackState,
  chatId: string | null,
  now: number,
): Set<string> {
  const settled = new Set<string>();
  for (const card of state.approvals)
    if (card.status !== 'pending') settled.add(`approval-${card.id}`);
  for (const card of state.policyCards)
    if (card.chatId === chatId && !isLivePolicy(card, now)) settled.add(`policy-${card.id}`);
  for (const card of state.settingCards)
    if (card.chatId === chatId && card.status !== 'pending') settled.add(`setting-${card.id}`);
  for (const card of state.intentQuestions)
    if (card.chatId === chatId && card.status !== 'pending') settled.add(`intent-${card.id}`);
  for (const card of state.credentialRequests)
    if (card.chatId === chatId && card.status !== 'pending') settled.add(`credential-${card.id}`);
  for (const card of state.skillProposals ?? [])
    if (card.chatId === chatId && card.status !== 'pending') settled.add(`skill-${card.id}`);
  for (const card of state.constraintProposals ?? [])
    if (card.status !== 'pending') settled.add(`constraint-${card.id}`);
  for (const card of state.scheduleProposals)
    if (card.chatId === chatId && card.status !== 'pending') settled.add(`schedule-${card.id}`);
  for (const card of state.scheduleChanges ?? [])
    if (card.chatId === chatId && card.status !== 'pending')
      settled.add(`schedule-change-${card.id}`);
  for (const req of ledgerRequests(state.userRequests))
    if (req.status !== 'pending') settled.add(req.id);
  return settled;
}

export function botPendingInputs(
  state: PendingFeedbackState,
  chat: Chat | undefined,
  chatId: string | null,
  now: number,
) {
  if (!chat) return [];
  const botChatIds = new Set(state.chats.filter((c) => c.botId === chat.botId).map((c) => c.id));
  const settled = knownSettledTargets(state, chatId, now);
  const seen = new Set<string>();
  const out: {
    target: string;
    chatId: string;
    body: string | null;
    priority: 'normal' | 'passive';
  }[] = [];
  for (const item of state.attention?.items ?? []) {
    if (item.kind !== 'input' || !botChatIds.has(item.chatId)) continue;
    if (item.chatId === chatId && settled.has(item.target)) continue;
    const key = `${item.chatId}:${item.target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      target: item.target,
      chatId: item.chatId,
      body: item.body ?? item.crossing ?? null,
      priority: item.priority === 'passive' ? 'passive' : 'normal',
    });
  }
  return out;
}

export function countPendingRequests(
  state: PendingFeedbackState,
  chat: Chat | undefined,
  chatId: string | null,
  now: number,
): number {
  const attentionCount = botPendingInputs(state, chat, chatId, now).length;
  const localCount =
    (state.constraintProposals ?? []).filter((card) => card.status === 'pending').length +
    state.approvals.filter((a) => a.status === 'pending').length +
    state.policyCards.filter((p) => p.chatId === chatId && isLivePolicy(p, now)).length +
    state.settingCards.filter((c) => c.chatId === chatId && c.status === 'pending').length +
    state.credentialRequests.filter((c) => c.chatId === chatId && c.status === 'pending').length +
    state.intentQuestions.filter((c) => c.chatId === chatId && c.status === 'pending').length +
    (state.skillProposals ?? []).filter((c) => c.chatId === chatId && c.status === 'pending')
      .length +
    state.scheduleProposals.filter((c) => c.chatId === chatId && c.status === 'pending').length +
    (state.scheduleChanges ?? []).filter((c) => c.chatId === chatId && c.status === 'pending')
      .length;
  return Math.max(attentionCount, localCount);
}

function summarizeAttentionInput(
  target: string,
  body: string | null,
  inOtherChat: boolean,
): { label: string; actionLabel: string } {
  const detail = target.startsWith('conversation-') ? questionSummary(body) : shortSummary(body);
  if (target.startsWith('constraint-')) {
    const base = detail ? `Proposed rule: “${detail}”` : 'Proposed rule needs your decision';
    return {
      label: inOtherChat ? `Other conversation · ${base}` : base,
      actionLabel: inOtherChat ? 'Open request' : 'Review rule',
    };
  }
  const kind = askWords(target);
  const base = detail ? `${kind}: ${detail}` : kind;
  return {
    label: inOtherChat ? `Other conversation · ${base}` : base,
    actionLabel: inOtherChat ? 'Open request' : 'Review',
  };
}

export function blockingPendingFeedback(
  state: PendingFeedbackState,
  chatId: string | null,
  now: number,
  pendingTotal: number,
): PendingStatus | null {
  const pendingCredential = state.credentialRequests.find(
    (card) => card.chatId === chatId && card.status === 'pending',
  );
  if (pendingCredential && chatId)
    return {
      label: 'Waiting for your credential · independent work can continue',
      active: false,
      elapsed: '',
      pending: {
        target: `credential-${pendingCredential.id}`,
        chatId,
        count: Math.max(1, pendingTotal),
        actionLabel: 'Review',
      },
    };
  const pendingSetting = state.settingCards.find(
    (card) => card.chatId === chatId && card.status === 'pending',
  );
  if (pendingSetting && chatId) {
    const title = shortSummary(settingChangeTitle(pendingSetting.payload));
    return {
      label: title ? `Setting request: ${title}` : 'Waiting for your timezone answer',
      active: false,
      elapsed: '',
      pending: {
        target: `setting-${pendingSetting.id}`,
        chatId,
        count: Math.max(1, pendingTotal),
        actionLabel: 'Review',
      },
    };
  }
  const pendingQuestion = state.intentQuestions.find(
    (card) => card.chatId === chatId && card.status === 'pending',
  );
  if (pendingQuestion && chatId)
    return {
      label: 'Waiting for your task answer · independent work can continue',
      active: false,
      elapsed: '',
      pending: {
        target: `intent-${pendingQuestion.id}`,
        chatId,
        count: Math.max(1, pendingTotal),
        actionLabel: 'Answer',
      },
    };
  if (
    state.intentQuestions.some(
      (card) =>
        card.chatId === chatId &&
        card.status === 'answered' &&
        ['pending', 'submitting'].includes(card.delivery ?? ''),
    )
  )
    return {
      label: 'Answer saved · waiting to continue the original task',
      active: false,
      elapsed: '',
    };
  const pendingApproval = state.approvals.find((a) => a.status === 'pending');
  const pendingPolicy = state.policyCards.find((p) => p.chatId === chatId && isLivePolicy(p, now));
  const pendingSchedule = state.scheduleProposals.find(
    (p) => p.chatId === chatId && p.status === 'pending',
  );
  if ((pendingApproval || pendingPolicy || pendingSchedule) && chatId)
    return {
      label: 'Needs your approval',
      active: false,
      elapsed: '',
      pending: {
        target: pendingApproval
          ? `approval-${pendingApproval.id}`
          : pendingPolicy
            ? `policy-${pendingPolicy.id}`
            : `schedule-${pendingSchedule!.id}`,
        chatId,
        count: Math.max(1, pendingTotal),
        actionLabel: 'Review',
      },
    };
  return null;
}

export function passiveProposalFeedback(
  state: PendingFeedbackState,
  chat: Chat | undefined,
  chatId: string | null,
  now: number,
  pendingTotal: number,
): PendingStatus | null {
  const skill = (state.skillProposals ?? []).find(
    (card) => card.chatId === chatId && card.status === 'pending',
  );
  if (skill && chatId) {
    return {
      label: 'Waiting for you to review a skill draft',
      active: false,
      elapsed: '',
      pending: {
        target: `skill-${skill.id}`,
        chatId,
        count: Math.max(1, pendingTotal),
        actionLabel: 'Review skill',
        passive: true,
      },
    };
  }
  const pendingConstraints = (state.constraintProposals ?? []).filter(
    (card) => card.status === 'pending',
  );
  if (pendingConstraints.length && chatId) {
    const first = pendingConstraints[0]!;
    const summary = shortSummary(first.text);
    const count = Math.max(pendingConstraints.length, pendingTotal);
    return {
      label: summary ? `Proposed rule: “${summary}”` : 'Proposed rule needs your decision',
      active: false,
      elapsed: '',
      pending: {
        target: `constraint-${first.id}`,
        chatId,
        count,
        actionLabel: 'Review rule',
        passive: true,
      },
    };
  }
  const scheduleChange = (state.scheduleChanges ?? []).find(
    (card) => card.chatId === chatId && card.status === 'pending',
  );
  if (scheduleChange && chatId) {
    const summary = shortSummary(scheduleChange.note);
    return {
      label: summary ? `Proposed schedule change: ${summary}` : 'Needs you to confirm a schedule',
      active: false,
      elapsed: '',
      pending: {
        target: `schedule-change-${scheduleChange.id}`,
        chatId,
        count: Math.max(1, pendingTotal),
        actionLabel: 'Review',
        passive: true,
      },
    };
  }
  const unhydrated = botPendingInputs(state, chat, chatId, now);
  if (unhydrated.length) {
    const preferred = unhydrated.find((item) => item.chatId === chatId) ?? unhydrated[0]!;
    const ledgerMatch =
      preferred.chatId === chatId
        ? ledgerRequests(state.userRequests).find(
            (req) => req.id === preferred.target && req.status === 'pending',
          )
        : undefined;
    const { label, actionLabel } = summarizeAttentionInput(
      preferred.target,
      preferred.body ?? ledgerMatch?.title ?? null,
      preferred.chatId !== chatId,
    );
    return {
      label,
      active: false,
      elapsed: '',
      pending: {
        target: preferred.target,
        chatId: preferred.chatId,
        count: Math.max(unhydrated.length, pendingTotal),
        actionLabel,
        passive: preferred.priority === 'passive',
      },
    };
  }
  const ledgerPending = ledgerRequests(state.userRequests).filter(
    (req) => req.status === 'pending',
  );
  if (ledgerPending.length && chatId) {
    const first = ledgerPending[0]!;
    const { label, actionLabel } = summarizeAttentionInput(first.id, first.title, false);
    return {
      label,
      active: false,
      elapsed: '',
      pending: {
        target: first.id,
        chatId,
        count: Math.max(ledgerPending.length, pendingTotal),
        actionLabel,
        passive: first.kind === 'constraint',
      },
    };
  }
  return null;
}
