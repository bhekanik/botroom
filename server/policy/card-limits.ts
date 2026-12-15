export const DECIDABLE_KINDS = [
  'job',
  'preference',
  'rule',
  'access',
  'knowledge',
  'tool',
  'secret_fill',
  'task',
];
export const APPROVAL_WINDOW_MS = 30 * 60_000;
export const CARD_PAYLOAD_BYTES = 16 * 1024;
export const WRITE_CARD_BYTES = 128 * 1024;
export const MAX_PENDING_CARDS = 100;
export const CARD_LIMITS: Set<unknown> = new Set(['payload_too_large', 'approval_backlog']);
export type CodedError = { code?: unknown; message: string };
