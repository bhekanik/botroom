import type { JournalJobRow } from '../journal.ts';
import type { Timestamp } from './messages.ts';

export type JobRow = JournalJobRow;
export type EventRow = { job_id: string; sequence: number; message: string };
export type ApprovalRow = {
  id: string;
  job_id: string;
  generation: number;
  fingerprint: string;
  request: string;
  deadline: Timestamp;
  decision: 'allow' | 'deny' | 'invalidated' | null;
};
export type SessionRow = { id: string; engine: string; cwd: string; model: string | null };
export type CountRow = { n: number };
