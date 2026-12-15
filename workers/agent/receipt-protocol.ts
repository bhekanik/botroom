import { receiptState } from '../journal.ts';
import type { ReceiptState, RetiredReceipt } from '../journal.ts';
import { TERMINAL } from './messages.ts';
import type { JobRow } from './rows.ts';

export const RECEIPT_PROTOCOL = Object.freeze({
  absent: Object.freeze({ execute: 'run', cancel: 'tombstone' }),
  retained: Object.freeze({
    execute: 'report-owner',
    cancel: 'abort-active',
    ack: 'settle',
    approval_decision: 'decide',
  }),
  retired: Object.freeze({ execute: 'report-tombstone', cancel: 'report-tombstone' }),
  compacted: Object.freeze({ execute: 'report-tombstone', cancel: 'report-tombstone' }),
});

type ReceiptTable = typeof RECEIPT_PROTOCOL;
type ReceiptMessageType = { [State in ReceiptState]: keyof ReceiptTable[State] }[ReceiptState];
export type ReceiptAction =
  | { [State in ReceiptState]: ReceiptTable[State][keyof ReceiptTable[State]] }[ReceiptState]
  | 'ignore';
type ReceiptRow = Partial<Record<ReceiptMessageType, ReceiptAction>>;
type ReceiptFacts = {
  row?: JobRow | null;
  retired?: RetiredReceipt | null;
  generation: number;
  active?: boolean;
};

export function receiptDecision(
  type: unknown,
  { row = null, retired = null, generation, active = false }: ReceiptFacts,
): ReceiptAction {
  const state = receiptState(row, retired);
  const action = (RECEIPT_PROTOCOL[state] as ReceiptRow)[type as ReceiptMessageType] ?? 'ignore';
  if (type === 'execute') return action;
  if (state === 'absent') return action === 'tombstone' && generation > 0 ? action : 'ignore';
  if (state === 'retained') {
    if (row!.generation !== generation) return 'ignore';
    if (action === 'settle') return TERMINAL.has((row as JobRow).status) ? action : 'ignore';
    if (action === 'abort-active') return active ? action : 'ignore';
    return action;
  }
  return (retired as RetiredReceipt).generation === generation ? action : 'ignore';
}
