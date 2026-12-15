import type { CostQuantity, CostRow, Costs, OwnerKeyUse, SourceTotal } from './costs.ts';
import { OWNER_KEY_USE } from './owner-key-use.ts';
import type { Timestamp } from './units.ts';

export type WindowRow = Omit<CostRow, 'currency'> & { rowid: number; ownerKeyUse: number | null };
type Bounds = { from: Timestamp; to: Timestamp; end: Timestamp };
type Held<Value> = {
  from: Timestamp;
  end: Timestamp;
  to: Timestamp;
  value: Value;
  counted: number;
  pending: WindowRow[];
};

const WINDOWS_KEPT = 24;
export const WINDOW_ROW_FIELDS = `rowid AS rowid,id,at,account,botId,chatId,runId,source,kind,resource,quantity,amountMicros,pricing,meta,
  ${OWNER_KEY_USE} AS ownerKeyUse`;

const bytes = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b));

function foldSource(rows: SourceTotal[], row: WindowRow): void {
  let index = rows.findIndex((entry) => bytes(entry.source, row.source) >= 0);
  if (index < 0) index = rows.length;
  if (rows[index]?.source !== row.source)
    rows.splice(index, 0, { source: row.source, events: 0, amountMicros: 0, quantity: {} });
  const entry = rows[index]!;
  entry.events += 1;
  entry.amountMicros += row.amountMicros || 0;
  for (const [key, value] of Object.entries(JSON.parse(row.quantity) as CostQuantity))
    entry.quantity[key] = (entry.quantity[key] || 0) + value;
}

function foldOwnerUse(rows: OwnerKeyUse[], row: WindowRow): void {
  if (row.ownerKeyUse !== 1) return;
  let index = rows.findIndex(
    (entry) => (bytes(entry.account, row.account) || bytes(entry.source, row.source)) >= 0,
  );
  if (index < 0) index = rows.length;
  const found = rows[index];
  if (found?.account !== row.account || found.source !== row.source)
    rows.splice(index, 0, { account: row.account, source: row.source, calls: 0, amountMicros: 0 });
  const entry = rows[index]!;
  entry.calls += 1;
  entry.amountMicros += row.amountMicros || 0;
}

export class UsageWindows {
  declare costs: Costs;
  declare seen: () => number;
  declare hold: () => void;
  held = new Map<string, Held<unknown>>();

  constructor(costs: Costs, seen: () => number, hold: () => void) {
    this.costs = costs;
    this.seen = seen;
    this.hold = hold;
  }

  clear(): void {
    this.held.clear();
  }

  note(row: WindowRow): void {
    for (const held of this.held.values())
      if (row.at >= held.from && row.at < held.end) held.pending.push(row);
  }

  #window<Value>(
    name: string,
    { from, to, end }: Bounds,
    load: (through: number) => Value,
    fold: (value: Value, row: WindowRow) => void,
  ): Value {
    this.hold();
    const key = `${name}\u0000${from}\u0000${end}`;
    const held = this.held.get(key) as Held<Value> | undefined;
    this.held.delete(key);
    if (held && to >= held.to) {
      const ready = held.pending.filter((row) => row.at < to);
      if (!ready.length || ready[0]!.rowid > held.counted) {
        for (const row of ready) fold(held.value, row);
        held.counted = ready.at(-1)?.rowid ?? held.counted;
        held.pending = held.pending.filter((row) => row.at >= to);
        held.to = to;
        this.held.set(key, held);
        return held.value;
      }
    }
    const through = this.seen();
    const pending =
      to < end
        ? (this.costs.db
            .prepare(
              `SELECT ${WINDOW_ROW_FIELDS} FROM cost_events WHERE at>=? AND at<? AND rowid<=? ORDER BY rowid`,
            )
            .all(to, end, through) as WindowRow[])
        : [];
    const value = load(through);
    this.held.set(key, { from, end, to, value, counted: through, pending });
    while (this.held.size > WINDOWS_KEPT) this.held.delete(this.held.keys().next().value!);
    return value;
  }

  workspace(bounds: Bounds): SourceTotal[] {
    return this.#window(
      'workspace',
      bounds,
      (through) => this.costs.workspaceTotals({ from: bounds.from, to: bounds.to, through }),
      foldSource,
    );
  }

  ownerUse(bounds: Bounds): OwnerKeyUse[] {
    return this.#window(
      'via-owner',
      bounds,
      (through) => this.costs.viaOwner({ from: bounds.from, to: bounds.to, through }),
      foldOwnerUse,
    );
  }
}
