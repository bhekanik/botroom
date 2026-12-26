import { ApiError, errorMessage, unexplained } from './api';

const CONFLICTS: readonly (readonly [RegExp, string])[] = [
  [/^Account session changed\b/, 'Your session'],
  [/^Title revision conflict\b/, 'The title'],
  [/^Approval changed or not found\b/, 'This approval'],
  [/^Review is stale\b/, 'This approval'],
  [/^Preference revision changed\b/, 'This setting'],
  [/^A newer change exists\b/, 'This setting'],
  [/^This computer[’']s tools changed\b/, 'This computer’s tools'],
];

const matchConflict = (error: unknown) => {
  if (error instanceof ApiError && error.network) return null;
  const message = error instanceof Error ? error.message : '';
  return CONFLICTS.find(([pattern]) => pattern.test(message)) ?? null;
};

export function isConflict(error: unknown): boolean {
  return matchConflict(error) !== null;
}

export function conflictLine(error: unknown): string | null {
  const match = matchConflict(error);
  return match ? changedLine(match[1]) : null;
}

export function changedLine(subject: string, check = 'it'): string {
  return `${subject} changed since you opened it. Check ${check} and try again.`;
}

export const isNetworkFailure = (error: unknown) => error instanceof ApiError && error.network;

export type SendFailure = {
  text: string;
  retry: boolean;
  refetch: boolean;
  unsure?: true;
};

export function sendFailure(error: unknown): SendFailure {
  if (isNetworkFailure(error))
    return {
      text: 'Can’t reach Botroom. Your message is still here. When you’re back, Botroom checks whether it went through.',
      retry: false,
      refetch: false,
      unsure: true,
    };
  if (error instanceof ApiError && error.code === 'outcome_unknown')
    return {
      text: 'Checking whether your message was accepted. It will appear here if it was.',
      retry: false,
      refetch: true,
      unsure: true,
    };
  if (isConflict(error))
    return { text: changedLine('Your session', 'this chat'), retry: true, refetch: true };
  if (error instanceof ApiError && error.code === 'unavailable')
    return { text: error.message, retry: true, refetch: false };
  if (error instanceof ApiError && error.status === 429)
    return {
      text: 'Botroom is busy. Your message is still here. Wait a moment, then send it again.',
      retry: true,
      refetch: false,
    };
  if (error instanceof ApiError && unexplained(error))
    return { text: 'Couldn’t send. Your message is still here.', retry: true, refetch: false };
  return {
    text: errorMessage(error, 'Couldn’t send. Your message is still here.'),
    retry: false,
    refetch: false,
  };
}

export function undoFailure(error: unknown): string {
  if (isNetworkFailure(error))
    return 'Undo didn’t go through. Check your connection and try again.';
  if (isConflict(error)) return 'Undo skipped: something changed it again since.';
  return errorMessage(error, 'Undo didn’t go through.');
}

export function statusReason(error: unknown): string {
  const stale = 'Botroom couldn’t load the latest. This may be out of date.';
  return error instanceof ApiError && !unexplained(error) ? errorMessage(error, stale) : stale;
}
