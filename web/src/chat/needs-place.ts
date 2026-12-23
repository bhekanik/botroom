import { NEEDS_KINDS, needsKind, settingsPlace } from '../../../contracts/display/waiting-words.ts';
import { waitingCards } from '@/transcript';
import type { WorkspaceState } from '@/data';

export type NeedsPlace = { settings: 'app-connections' | 'models' } | { card: string };
type Resolve = (target: string, state: WorkspaceState) => NeedsPlace | null;

const card: Resolve = (target, state) =>
  waitingCards(state).has(target) ? { card: target } : null;

const settings: Resolve = (target) => {
  const place = settingsPlace(target);
  return place ? { settings: place } : null;
};

export const NEEDS_PLACES: Readonly<Record<string, Resolve>> = {
  approval: card,
  policy: card,
  intent: card,
  setting: card,
  credential: card,
  skill: card,
  constraint: card,
  schedule: card,
  setup: (target, state) =>
    state.onboarding?.botId === target.slice('setup-'.length) ? { card: 'setup' } : null,
  reconnect: settings,
  chatgpt: settings,
};

export const unresolvedNeeds = (): string[] =>
  NEEDS_KINDS.filter((kind) => !Object.hasOwn(NEEDS_PLACES, kind));

export function needsPlace(target: string, state: WorkspaceState): NeedsPlace | null {
  const kind = needsKind(target);
  return kind && Object.hasOwn(NEEDS_PLACES, kind) ? NEEDS_PLACES[kind]!(target, state) : null;
}

export const STILL_WAITING =
  'That item is still waiting, but it couldn’t be shown here. Open your requests to answer it.';
export const stillWaiting = (target: string, attention: WorkspaceState['attention']): boolean =>
  (attention?.items ?? []).some((item) => item.target === target);
