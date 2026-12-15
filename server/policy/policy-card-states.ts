import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { moveStatus } from '../store/index.ts';

type CardEventRule = {
  readonly from: readonly string[];
  readonly to: string;
  readonly afterOwnEffect?: readonly string[];
};

export const DEAD_CARD_STATUSES = Object.freeze(['denied', 'invalidated', 'cancelled', 'expired']);
export const isDeadCard = (status: string): boolean => DEAD_CARD_STATUSES.includes(status);

export const CARD_EVENTS = Object.freeze({
  allow: Object.freeze({ from: ['pending'], to: 'approved', afterOwnEffect: ['invalidated'] }),
  allow_and_spend: Object.freeze({
    from: ['pending'],
    to: 'applied',
    afterOwnEffect: ['invalidated'],
  }),
  deny: Object.freeze({ from: ['pending'], to: 'denied', afterOwnEffect: ['invalidated'] }),
  apply: Object.freeze({ from: ['pending'], to: 'applied', afterOwnEffect: ['invalidated'] }),
  consume: Object.freeze({ from: ['approved'], to: 'applied' }),
  expire: Object.freeze({ from: ['pending', 'approved'], to: 'expired' }),
  invalidate: Object.freeze({ from: ['pending', 'approved'], to: 'invalidated' }),
  invalidate_spent: Object.freeze({ from: ['applied'], to: 'invalidated' }),
  cancel: Object.freeze({ from: ['pending', 'approved'], to: 'cancelled' }),
  repair_consumed: Object.freeze({ from: ['expired'], to: 'applied' }),
  record_recovered: Object.freeze({
    from: ['pending', 'approved', 'invalidated', 'expired', 'cancelled'],
    to: 'applied',
  }),
});

export const CARD_CREATION = Object.freeze({ ask: 'pending', record_refusal: 'denied' });

export type CardEvent = keyof typeof CARD_EVENTS;
export type CardStatus =
  | (typeof CARD_EVENTS)[CardEvent]['to']
  | (typeof CARD_CREATION)[keyof typeof CARD_CREATION];
export type ReviewedCard = {
  fingerprint: string;
  revision: number;
  deadline: number;
  status: string;
};
export type ReviewRefusal = 'missing' | 'fingerprint' | 'revision' | 'deadline' | 'status';
export type CardMove = {
  where?: string;
  args?: SQLInputValue[];
  revision?: number;
  payload?: string;
  ownEffect?: boolean;
};

export const SETTLED_BY = Object.freeze({
  allow: Object.freeze(['approved', 'applied']),
  deny: Object.freeze(['denied']),
});

const own = Object.hasOwn;

export function cardFrom(
  event: CardEvent,
  { ownEffect = false }: { ownEffect?: boolean } = {},
): string[] {
  const entry: CardEventRule | null = own(CARD_EVENTS, event) ? CARD_EVENTS[event] : null;
  if (!entry) throw new Error(`Unknown card event ${String(event)}.`);
  return ownEffect && entry.afterOwnEffect
    ? [...entry.from, ...entry.afterOwnEffect]
    : [...entry.from];
}

export function reviewRefusal(
  card: ReviewedCard | null | undefined,
  { fingerprint, revision, now }: { fingerprint: unknown; revision?: number; now: number },
): ReviewRefusal | null {
  if (!card) return 'missing';
  if (card.fingerprint !== fingerprint) return 'fingerprint';
  if (revision !== undefined && card.revision !== revision) return 'revision';
  if (card.deadline <= now) return 'deadline';
  if (card.status !== 'pending') return 'status';
  return null;
}

export function moveCards(
  db: DatabaseSync,
  event: CardEvent,
  { where = '1=1', args = [], revision, payload, ownEffect = false }: CardMove = {},
): number | bigint {
  const set = [
    ...(revision === undefined ? [] : ['revision=?']),
    ...(payload === undefined ? [] : ['payload=?']),
  ].join(',');
  const values = [
    ...(revision === undefined ? [] : [revision]),
    ...(payload === undefined ? [] : [payload]),
  ];
  return moveStatus(db, 'policy_cards', cardFrom(event, { ownEffect }), CARD_EVENTS[event].to, {
    set,
    values,
    where,
    args,
  });
}

export function invalidateStaleKnowledgeCards(
  db: DatabaseSync,
  noteId: string,
  revision: number,
): number | bigint {
  return moveCards(db, 'invalidate', {
    where:
      "status='pending' AND json_extract(payload,'$.kind')='knowledge' AND json_extract(payload,'$.id')=? AND json_extract(payload,'$.expectedRevision')<>?",
    args: [noteId, revision],
  });
}

export function invalidateStaleResponsibilityCards(
  db: DatabaseSync,
  botId: string,
  revision: number,
): number | bigint {
  return moveCards(db, 'invalidate', {
    where:
      "status='pending' AND json_extract(payload,'$.kind')='preference' AND json_extract(payload,'$.change.setting')='responsibility' AND json_extract(payload,'$.change.botId')=? AND json_extract(payload,'$.change.expectedRevision')<>?",
    args: [botId, revision],
  });
}

export function recordRecoveredCard(db: DatabaseSync, id: string): number | bigint {
  return moveCards(db, 'record_recovered', { where: 'id=?', args: [id] });
}

export function settleCardNotNeeded(db: DatabaseSync, id: string, reason: string): boolean {
  const trimmed = typeof reason === 'string' ? reason.trim() : '';
  if (!trimmed) throw new Error('A not_needed card outcome requires a non-empty reason.');
  if (!moveCards(db, 'invalidate', { where: 'id=?', args: [id] })) return false;
  db.prepare('INSERT INTO policy_outcomes VALUES (?,?)').run(
    id,
    JSON.stringify({ decision: 'not_needed', reason: trimmed }),
  );
  return true;
}
