import { FAILURE_CLASSES } from './model-fallback.ts';

export function reasonOf(kind: string | null | undefined): string {
  return (
    FAILURE_CLASSES.find((rule) => rule.kind === kind)?.reason ??
    SKIP_REASONS[kind as string] ??
    'model error'
  );
}

export const SKIP_REASONS: Readonly<Record<string, string>> = Object.freeze({
  no_key: 'no OpenRouter key on your account',
  not_offered: 'not available to your account now',
  images: 'can’t read the attached images',
  attempt_limit: 'not tried: this reply reached its attempt limit',
});
