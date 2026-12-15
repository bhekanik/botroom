import { randomUUID } from 'node:crypto';
import type { Micros, Timestamp } from './units.ts';

export const UNKNOWN_SPEND =
  'The provider may have billed this request. Final usage is unknown, so its estimated cost remains reserved.';

export type SpendHoldState = 'held' | 'dispatched' | 'unknown' | 'settled' | 'released';
export type SpendHoldEvent = 'dispatch' | 'release' | 'settle' | 'lose';
type SpendHoldEdges = Readonly<
  Record<SpendHoldState, Readonly<Partial<Record<SpendHoldEvent, SpendHoldState>>>>
>;

type SpendHold = {
  id: string;
  account: string;
  holder: string;
  amountMicros: Micros;
  resource: string;
  at: Timestamp;
  state: SpendHoldState;
  reason: string | null;
};
export type UnknownSpendHold = Pick<
  SpendHold,
  'id' | 'amountMicros' | 'resource' | 'at' | 'reason'
>;

type Fetch = typeof globalThis.fetch;
export type SpendHoldHandle = {
  id: string;
  release: () => void;
  fetch: (fetchImpl: Fetch) => Fetch;
  finish: (outcome?: { complete?: boolean; record?: () => unknown }) => void;
};

export const SPEND_HOLD_EDGES: SpendHoldEdges = Object.freeze({
  held: Object.freeze({ dispatch: 'dispatched', release: 'released' }),
  dispatched: Object.freeze({ settle: 'settled', lose: 'unknown' }),
  unknown: Object.freeze({}),
  settled: Object.freeze({}),
  released: Object.freeze({}),
});

export class PersonalSpendHolds {
  declare now: () => Timestamp;
  declare items: Map<string, SpendHold>;
  declare reserved: Map<string, Micros>;

  constructor({ now = Date.now }: { now?: () => Timestamp } = {}) {
    this.now = now;
    this.items = new Map();
    this.reserved = new Map();
  }

  #move(item: SpendHold, event: SpendHoldEvent): boolean {
    const next = SPEND_HOLD_EDGES[item.state]?.[event];
    if (!next) return false;
    item.state = next;
    if (next === 'released' || next === 'settled') this.#forget(item);
    return true;
  }

  #forget(item: SpendHold): void {
    this.items.delete(item.id);
    for (const who of new Set([item.account, item.holder])) {
      const left = (this.reserved.get(who) ?? 0) - item.amountMicros;
      if (left > 0) this.reserved.set(who, left);
      else this.reserved.delete(who);
    }
  }

  release(id: string): void {
    const item = this.items.get(id);
    if (item) this.#move(item, 'release');
  }

  reserve({
    account,
    holder = account,
    amountMicros,
    resource,
  }: {
    account: string;
    holder?: string;
    amountMicros: Micros;
    resource: string;
  }): SpendHoldHandle {
    const id = randomUUID();
    const accounts = [...new Set([account, holder])];
    const item: SpendHold = {
      id,
      account,
      holder,
      amountMicros,
      resource,
      at: this.now(),
      state: 'held',
      reason: null,
    };
    this.items.set(id, item);
    for (const who of accounts)
      this.reserved.set(who, (this.reserved.get(who) ?? 0) + amountMicros);
    let finalized = false;
    const release = () => this.release(id);
    return {
      id,
      release,
      fetch: (fetchImpl) => (url, init) => {
        const signal = init?.signal ?? (url instanceof Request ? url.signal : undefined);
        signal?.throwIfAborted();
        if (!this.#move(item, 'dispatch'))
          throw new Error(
            'This paid attempt was already dispatched. Its final usage must be checked before another dispatch.',
          );
        return fetchImpl(url, init);
      },
      finish: ({ complete = false, record = () => true } = {}) => {
        if (finalized) return;
        finalized = true;
        let recorded = false;
        try {
          recorded = record() === true;
        } finally {
          if (item.state === 'held') this.#move(item, 'release');
          else if (item.state === 'dispatched' && complete && recorded) this.#move(item, 'settle');
          else if (this.#move(item, 'lose')) {
            item.reason = recorded ? UNKNOWN_SPEND : `Usage could not be saved. ${UNKNOWN_SPEND}`;
          }
        }
      },
    };
  }

  unknown(account: string): UnknownSpendHold[] {
    return [...this.items.values()]
      .filter(
        (item) => item.state === 'unknown' && (item.account === account || item.holder === account),
      )
      .map(({ id, amountMicros, resource, at, reason }) => ({
        id,
        amountMicros,
        resource,
        at,
        reason,
      }));
  }
}
