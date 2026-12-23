const NEEDS: Readonly<Record<string, string>> = Object.freeze({
  approval: 'Needs your approval',
  policy: 'Needs your approval',
  intent: 'Needs your answer',
  setting: 'Needs a setting from you',
  credential: 'Needs a credential from you',
  skill: 'Needs you to review a skill',
  constraint: 'Needs you to decide a rule',
  schedule: 'Needs you to confirm a schedule',
  setup: 'Needs you to finish setting up',
  reconnect: 'Needs you to sign in to an app again',
  chatgpt: 'Needs you to sign in to ChatGPT again',
});
export const NEEDS_KINDS: readonly string[] = Object.freeze(Object.keys(NEEDS));
const APPROVALS = new Set(['approval', 'policy', 'skill', 'schedule']);

const kindOf = (target: string) => target.split('-')[0]!;
export const needsKind = (target: string): string | null =>
  Object.hasOwn(NEEDS, kindOf(target)) ? kindOf(target) : null;

export const askWords = (target: string): string =>
  Object.hasOwn(NEEDS, kindOf(target)) ? NEEDS[kindOf(target)]! : 'Needs you';
const SETTINGS_PLACES: Readonly<Record<string, 'app-connections' | 'models'>> = Object.freeze({
  reconnect: 'app-connections',
  chatgpt: 'models',
});
export const settingsPlace = (target: string): 'app-connections' | 'models' | null =>
  Object.hasOwn(SETTINGS_PLACES, kindOf(target)) ? SETTINGS_PLACES[kindOf(target)]! : null;
export const asksApproval = (target: string): boolean => APPROVALS.has(kindOf(target));
export const failureWords = (target: string): string =>
  target.startsWith('job-') ? 'A computer task didn’t finish' : 'Couldn’t finish';
export const waitingWords = (words: string, count: number): string =>
  count > 1 ? `${words} · ${count} waiting` : words;
