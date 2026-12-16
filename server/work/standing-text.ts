import {
  maxConfidentiality,
  setStandingTaint,
  standingTaintConfidentiality,
  type Confidentiality,
} from '../trust/index.ts';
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
  meta: { tainted?: boolean; taintConfidentiality?: Confidentiality },
  at: number,
  before: WorkText | null,
  after: Partial<WorkText>,
): void {
  if (before) {
    const merged = { ...before, ...after };
    if (!TEXT_FIELDS.some((field) => before[field] !== merged[field])) return;
  }
  const tainted = meta.tainted === true;
  const confidentiality = tainted
    ? (maxConfidentiality([
        before ? standingTaintConfidentiality(db, 'work', id) : null,
        meta.taintConfidentiality ?? 'private',
      ]) ?? 'private')
    : 'private';
  setStandingTaint(db, 'work', id, tainted, at, confidentiality);
}

export function markWorkCloseText(
  db: DatabaseSync,
  id: string,
  meta: { tainted?: boolean; taintConfidentiality?: Confidentiality },
  at: number,
): void {
  if (meta.tainted !== true) return;
  const confidentiality =
    maxConfidentiality([
      standingTaintConfidentiality(db, 'work', id),
      meta.taintConfidentiality ?? 'private',
    ]) ?? 'private';
  setStandingTaint(db, 'work', id, true, at, confidentiality);
}

export function markOutcomeText(
  db: DatabaseSync,
  id: string,
  meta: { tainted?: boolean; taintConfidentiality?: Confidentiality },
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
  const tainted = meta.tainted === true;
  const confidentiality = tainted
    ? (maxConfidentiality([
        standingTaintConfidentiality(db, 'work', id),
        meta.taintConfidentiality ?? 'private',
      ]) ?? 'private')
    : 'private';
  setStandingTaint(db, 'work', id, tainted, at, confidentiality);
}
