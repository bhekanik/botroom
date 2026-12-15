export type EntryMessage = {
  role: string;
  content?: string | { type: string; text?: string }[] | null;
  timestamp?: number;
};
export type PiEntry = {
  id: string | number;
  kind?: string;
  data?: { runId?: string } | null;
  model?: EntryMessage[] | null;
};
export type EntryPage = { items: PiEntry[]; next?: unknown };
