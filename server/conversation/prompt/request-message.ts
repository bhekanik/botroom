import type { PiMessage } from '../record/pi-entry.ts';

export type RequestMessage = PiMessage & {
  sections?: Record<string, unknown> | null;
  toolsAdded?: unknown;
  toolsRemoved?: unknown;
};
