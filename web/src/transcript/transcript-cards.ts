import { chatPreferenceRecords, preferenceToolSpans } from './preference-records';
import { cardDismissalKey, type WorkspaceState } from '@/data';
import { coordinatorInput } from '../../../contracts/display/transcript-input';
import { textOf } from './work';
import { RESET_ENTRY, messageKeys } from './transcript-messages';
import type { CardRef, SetupMode } from './transcript-rows';

export type Placed = { created: number | null; ref: CardRef; key: string };

export function waitingCards(state: WorkspaceState, now = Date.now()): Set<string> {
  const waiting = new Set<string>();
  for (const a of state.approvals) if (a.status === 'pending') waiting.add(`approval-${a.id}`);
  for (const p of state.policyCards)
    if (p.status === 'pending' && (!p.deadline || p.deadline > now)) waiting.add(`policy-${p.id}`);
  for (const q of state.intentQuestions) if (q.status === 'pending') waiting.add(`intent-${q.id}`);
  for (const c of state.settingCards) if (c.status === 'pending') waiting.add(`setting-${c.id}`);
  for (const c of state.credentialRequests)
    if (c.status === 'pending') waiting.add(`credential-${c.id}`);
  for (const p of state.skillProposals) if (p.status === 'pending') waiting.add(`skill-${p.id}`);
  for (const p of state.constraintProposals)
    if (p.status === 'pending') waiting.add(`constraint-${p.id}`);
  for (const p of state.scheduleProposals)
    if (p.status === 'pending') waiting.add(`schedule-${p.id}`);
  for (const p of state.scheduleChanges)
    if (p.status === 'pending') waiting.add(`schedule-change-${p.id}`);
  return waiting;
}

export type AskQueue = { live: string | null; waiting: readonly string[] };
export function askQueue(
  state: WorkspaceState,
  chatId: string,
  placed = chatCards(state, chatId),
  dismissed?: ReadonlySet<string>,
): AskQueue {
  const pending = waitingCards(state);
  const keys = placed
    .filter((card) => pending.has(card.key) && !dismissed?.has(cardDismissalKey(chatId, card.key)))
    .sort((a, b) => (a.created ?? Infinity) - (b.created ?? Infinity))
    .map((card) => card.key);
  return { live: keys[0] ?? null, waiting: keys.slice(1) };
}

export function activeSetupHere(
  state: Pick<WorkspaceState, 'onboarding'>,
  chatId: string,
): boolean {
  return state.onboarding?.status === 'active' && state.onboarding.editorChatId === chatId;
}

function lastUserMessage(state: WorkspaceState): number {
  let last = -Infinity;
  for (const entry of state.view?.entries ?? []) {
    if (entry.kind === RESET_ENTRY || coordinatorInput(entry)) continue;
    for (const m of entry.model) {
      if (m.role !== 'user') continue;
      const text = textOf(m.content);
      if (text) last = Math.max(last, m.timestamp ?? 0);
    }
  }
  return last;
}

export function liveAskHere(
  state: WorkspaceState,
  chatId: string,
  lastUser = lastUserMessage(state),
  now = Date.now(),
): boolean {
  const here = (row: { chatId: string; status: string }) =>
    row.chatId === chatId && row.status === 'pending';
  return (
    state.approvals.some((a) => a.status === 'pending') ||
    state.policyCards.some((p) => here(p) && (!p.deadline || p.deadline > now)) ||
    state.intentQuestions.some(here) ||
    state.settingCards.some(here) ||
    state.credentialRequests.some(here) ||
    state.skillProposals.some(here) ||
    state.constraintProposals.some((p) => p.status === 'pending') ||
    state.scheduleProposals.some(here) ||
    state.scheduleChanges.some(here) ||
    state.reminderRequests.some(
      (r) =>
        r.chatId === chatId && r.schedule?.enabled === true && (r.created ?? -Infinity) > lastUser,
    )
  );
}

export function liveSetupMode(
  state: WorkspaceState,
  chatId: string,
  botId: string,
): SetupMode | null {
  if (state.onboarding?.botId !== botId || !activeSetupHere(state, chatId)) return null;
  const lastUser = lastUserMessage(state);
  if (liveAskHere(state, chatId, lastUser)) return 'waiting';
  return lastUser === -Infinity && !state.view?.window?.hasEarlier ? 'full' : 'compact';
}

export function chatCards(state: WorkspaceState, chatId: string): Placed[] {
  const spans = preferenceToolSpans(messageKeys(state.view));
  const out: Placed[] = [];
  for (const a of state.approvals)
    out.push({ created: a.created, ref: { kind: 'approval', id: a.id }, key: `approval-${a.id}` });
  for (const p of state.policyCards)
    if (p.chatId === chatId)
      out.push({ created: p.created, ref: { kind: 'policy', id: p.id }, key: `policy-${p.id}` });
  for (const p of chatPreferenceRecords(state.preferenceAudit, chatId, spans))
    out.push({
      created: p.created,
      ref: { kind: 'preference', id: p.id },
      key: `preference-${p.id}`,
    });
  for (const q of state.intentQuestions)
    if (q.chatId === chatId)
      out.push({ created: q.created, ref: { kind: 'intent', id: q.id }, key: `intent-${q.id}` });
  for (const s of state.settingCards)
    if (s.chatId === chatId)
      out.push({ created: s.created, ref: { kind: 'setting', id: s.id }, key: `setting-${s.id}` });
  for (const c of state.credentialRequests)
    if (c.chatId === chatId)
      out.push({
        created: c.created,
        ref: { kind: 'credential', id: c.id },
        key: `credential-${c.id}`,
      });
  for (const s of state.skillProposals)
    if (s.chatId === chatId)
      out.push({ created: s.created, ref: { kind: 'skill', id: s.id }, key: `skill-${s.id}` });
  for (const c of state.constraintProposals)
    out.push({
      created: c.created,
      ref: { kind: 'constraint', id: c.id },
      key: `constraint-${c.id}`,
    });
  for (const s of state.scheduleProposals)
    if (s.chatId === chatId)
      out.push({
        created: s.created,
        ref: { kind: 'schedule', id: s.id },
        key: `schedule-${s.id}`,
      });
  for (const s of state.scheduleChanges)
    if (s.chatId === chatId)
      out.push({
        created: s.created,
        ref: { kind: 'scheduleChange', id: s.id },
        key: `schedule-change-${s.id}`,
      });
  for (const r of state.reminderRequests)
    if (r.chatId === chatId && r.schedule)
      out.push({
        created: r.created,
        ref: { kind: 'reminder', id: r.runId },
        key: `reminder-${r.runId}`,
      });
  for (const a of state.aboutYou?.saved ?? [])
    if (a.chatId === chatId)
      out.push({
        created: a.created,
        ref: { kind: 'aboutYou', id: a.id },
        key: `about-you-${a.id}`,
      });
  return out;
}
