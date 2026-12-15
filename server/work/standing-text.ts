import { setStandingTaint } from '../trust/index.ts';
import type { DatabaseSync } from 'node:sqlite';

export type WorkText = {
  title: string;
  kind: string;
  doneWhen: string;
  nextAction: string | null;
  waitingOn: string | null;
  evidence: string | null;
};

const TEXT_FIELDS = ['title', 'kind', 'doneWhen', 'nextAction', 'waitingOn', 'evidence'] as const;

export function markWorkItemText(
  db: DatabaseSync,
  id: string,
  meta: { tainted?: boolean },
  at: number,
  before: WorkText | null,
  after: Partial<WorkText>,
): void {
  if (before) {
    const merged = { ...before, ...after };
    if (!TEXT_FIELDS.some((field) => before[field] !== merged[field])) return;
  }
  setStandingTaint(db, 'work', id, meta.tainted === true, at);
}

export function markOutcomeText(
  db: DatabaseSync,
  id: string,
  meta: { tainted?: boolean },
  at: number,
  before: WorkText,
  nextAction: string | null,
  waitingOn: string | null,
  evidence: string | null,
): void {
  const written = { nextAction, waitingOn, evidence };
  const changed = (['nextAction', 'waitingOn', 'evidence'] as const).some(
    (field) => written[field] !== null && written[field] !== before[field],
  );
  if (!changed) return;
  setStandingTaint(db, 'work', id, meta.tainted === true, at);
}
