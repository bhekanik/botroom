export type PiPart = {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  arguments?: unknown;
  data?: string;
  mimeType?: string;
};
export type PiMessage = {
  role: string;
  content?: string | PiPart[] | null;
  timestamp?: number;
  errorMessage?: string;
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  details?: unknown;
  stopReason?: string;
  provider?: string;
  quiet?: boolean;
};
export type PiEntryData = {
  runId?: string;
  token?: string;
  coordinator?: boolean;
  slice?: unknown;
  replyTo?: unknown;
  continues?: unknown;
  keepPreviousReply?: boolean;
  after?: string | null;
  attachments?: unknown;
};
export type PiEntry = {
  id: string | number;
  kind?: string;
  data?: PiEntryData | null;
  model?: PiMessage[] | null;
  journalEntryId?: string;
};
