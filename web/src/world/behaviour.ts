import type { ActivityState } from '@/faces';

export const ZONES = ['work', 'lounge', 'nook', 'edge', 'floor'] as const;
export type Zone = (typeof ZONES)[number];

export type BubbleKind = 'speech' | 'muted' | 'thought' | 'wait' | 'sleep' | 'chat';

export type Behaviour = {
  zone: Zone | 'here';
  facesViewer: boolean;
  bubble: BubbleKind | null;
  attention: boolean;
  dim: boolean;
  sits: boolean;
  slumps: boolean;
  laptop: boolean;
  wanders: boolean;
};

const base: Behaviour = {
  zone: 'here',
  facesViewer: false,
  bubble: null,
  attention: false,
  dim: false,
  sits: false,
  slumps: false,
  laptop: false,
  wanders: false,
};

export const BEHAVIOUR: Record<ActivityState, Behaviour> = {
  'needs-you': { ...base, zone: 'here', facesViewer: true, bubble: 'speech', attention: true },
  failed: { ...base, zone: 'here', facesViewer: true, bubble: 'muted', slumps: true },
  working: { ...base, zone: 'work', laptop: true },
  writing: { ...base, zone: 'work', bubble: 'thought', laptop: true },
  thinking: { ...base, zone: 'here', bubble: 'thought' },
  waiting: { ...base, zone: 'lounge', bubble: 'wait', sits: true },
  dreaming: { ...base, zone: 'nook', bubble: 'sleep' },
  offline: { ...base, zone: 'edge', dim: true },
  idle: { ...base, zone: 'floor', wanders: true },
  done: { ...base, zone: 'floor', wanders: true },
};

export const ATTENTION_MS = 4000;

export function bubbleText(state: ActivityState, label: string): string {
  if (state === 'failed') return 'Last run failed';
  return label;
}

export function bubbleKind(
  state: ActivityState,
  partner: string | null | undefined,
  settled: boolean,
): BubbleKind | null {
  if (partner && state === 'working') return settled ? 'chat' : null;
  const behaviour = BEHAVIOUR[state];
  return behaviour.zone === 'here' || settled ? behaviour.bubble : null;
}
