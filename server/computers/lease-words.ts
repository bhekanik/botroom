import type { ComputerProfile } from './manager.ts';
import { HOME_FULL_ASK, largestSentence } from './home-full.ts';

const REASONS: Record<string, string> = {
  concurrency_limit:
    'Too many computers are running in this workspace right now. It starts when one stops.',
  computer_host_capacity: 'The computer host is full right now. It starts when a slot frees up.',
  computer_home_full:
    'This bot’s computer is over its storage limit. Clear some of its files to start it again.',
  computer_home_in_use: 'This bot’s computer is already running on that host.',
  computer_host_unavailable: 'No computer host is online right now.',
  computer_host_update_required:
    'This computer host needs an update before it can keep bot computers running without a time limit.',
  computer_home_move_update_required:
    'This computer’s host needs an update before the bot can use its protected computer again.',
  computer_unavailable: 'This bot’s computer can’t start right now.',
  computer_limits_not_enforced:
    'The host could not apply this computer’s memory and CPU limits, so it stopped the computer.',
  computer_hardening_failed:
    'The host found this computer less contained than it should be, so it stopped the computer and kept it for review.',
  cloud_budget_exhausted:
    'This bot’s owner has used this month’s computer minutes. They reset on the 1st.',
  person_desktop_update_required:
    'This computer’s host needs an update before you can open the bot’s computer yourself. The bot can still use it.',
};
const UNAVAILABLE: Record<string, string> = {
  podman_failed: 'The host’s container runtime would not start it.',
  podman_timeout: 'The host’s container runtime did not answer in time.',
  podman_missing: 'The host has no container runtime.',
  image_missing: 'The host no longer has the bot’s computer image.',
  scope_unavailable: 'The host could not place it under its network guard.',
  guard_stale: 'The host’s network guard is still reloading.',
};
export function plainReason(
  reason: string,
  { detail, largest }: { detail?: unknown; largest?: unknown } = {},
): string {
  if (!Object.hasOwn(REASONS, reason)) return reason;
  if (reason === 'computer_unavailable' && Object.hasOwn(UNAVAILABLE, detail as string))
    return `${REASONS[reason]} ${UNAVAILABLE[detail as string]}`;
  const names = reason === 'computer_home_full' ? largestSentence(largest) : '';
  return names ? `${REASONS[reason]} ${names} ${HOME_FULL_ASK}` : REASONS[reason]!;
}

export function profileForNeeds(
  needs = 'general',
  profile: ComputerProfile = 'general',
): ComputerProfile {
  if (!['general', 'credential'].includes(needs))
    throw new Error('Choose general or credential work.');
  return needs === 'credential' ? 'protected' : profile;
}
