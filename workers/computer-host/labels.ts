import { fail } from './errors.ts';
import type { ComputerIdentity, ComputerLabels, LabelRecord } from './records.ts';

export const CONTAINER_ID = /^[0-9a-f]{64}$/;
export const HOME = /^[0-9a-f]{32}$/;
export const HOME_PATH = '/home/botroom';
export const LABEL_KEYS = [
  'botroomWorkspace',
  'botroomComputer',
  'botroomOperation',
  'botroomRole',
];
export const PROFILE_KEY = 'botroomProfile';
export const PROTECTED = 'protected';
export function identityOf(labels: LabelRecord): ComputerIdentity {
  return {
    ...Object.fromEntries(
      LABEL_KEYS.filter((key) => typeof labels[key] === 'string').map((key) => [key, labels[key]]),
    ),
    ...([PROTECTED, 'public'].includes(labels[PROFILE_KEY] as string)
      ? { [PROFILE_KEY]: labels[PROFILE_KEY] }
      : {}),
  } as ComputerIdentity;
}
export const TOKEN = /^[A-Za-z0-9._-]{1,128}$/;

export function labelsOf(value: LabelRecord | null | undefined, workspace: string): ComputerLabels {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw fail('invalid_labels', true);
  const keys = Object.keys(value);
  const expected = PROFILE_KEY in value ? [...LABEL_KEYS, PROFILE_KEY] : LABEL_KEYS;
  if (keys.length !== expected.length || !expected.every((key) => keys.includes(key)))
    throw fail('invalid_labels', true);
  if (PROFILE_KEY in value && ![PROTECTED, 'public'].includes(value[PROFILE_KEY] as string))
    throw fail('invalid_labels', true);
  for (const key of LABEL_KEYS) {
    if (
      typeof value[key] !== 'string' ||
      !value[key] ||
      value[key].length > 200 ||
      /[\0-\x1f\x7f]/.test(value[key])
    )
      throw fail('invalid_labels', true);
  }
  if (value.botroomWorkspace !== workspace) throw fail('workspace_mismatch', true);
  return {
    ...Object.fromEntries(LABEL_KEYS.map((key) => [key, value[key]])),
    ...(PROFILE_KEY in value ? { [PROFILE_KEY]: value[PROFILE_KEY] } : {}),
  } as ComputerLabels;
}
