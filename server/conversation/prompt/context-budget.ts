import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../../store/index.ts';

export type ContextBudget = {
  contextWindow: number;
  usable: number;
  warnAt: number;
  compactAt: number;
  keepRecent: number;
};
export type BudgetPolicy = {
  reserveTokens?: number;
  backgroundTokens?: number;
  enabled?: boolean;
  keepRecentTokens?: number;
};
export type CutTrigger = 'budget' | 'overflow' | 'manual' | 'warm_cache';
export type ContextState =
  | { state: 'getting_long' }
  | { state: 'settled' }
  | { state: 'condensed'; condensedEntries: unknown; compactionId: unknown };
type ContextBudgetRow = ContextBudget & {
  chatId: string;
  resource: string;
  policy: string;
  computed: number;
};

export const BUDGET = Object.freeze({
  reserveTokens: 16_384,
  safetyTokens: 2_000,
  warnShare: 0.7,
  compactShare: 0.85,
  keepRecentTokens: 20_000,
  warmCacheIdleMs: 10 * 60_000,
});

export function contextBudget(
  contextWindow: number | null | undefined,
  policy: BudgetPolicy = {},
): ContextBudget | null {
  if (!Number.isSafeInteger(contextWindow) || contextWindow! <= 0) return null;
  const usable = contextWindow! - BUDGET.reserveTokens - BUDGET.safetyTokens;
  if (usable <= 0) return null;
  const { reserveTokens = BUDGET.reserveTokens, backgroundTokens = 0, enabled = true } = policy;
  const piFirstTrigger = contextWindow! - reserveTokens - Math.max(0, backgroundTokens);
  const compactAt = Math.floor(
    enabled ? Math.min(BUDGET.compactShare * usable, piFirstTrigger) : BUDGET.compactShare * usable,
  );
  const warnAt = Math.floor(
    Math.min(BUDGET.warnShare * usable, (compactAt * BUDGET.warnShare) / BUDGET.compactShare),
  );
  return compactAt > 0
    ? ({
        contextWindow,
        usable,
        warnAt,
        compactAt,
        keepRecent: policy.keepRecentTokens ?? BUDGET.keepRecentTokens,
      } as ContextBudget)
    : null;
}

export class ContextBudgets {
  declare db: DatabaseSync;
  declare now: () => number;
  constructor(store: Pick<Store, 'db'>, { now = Date.now }: { now?: () => number } = {}) {
    this.db = store.db;
    this.now = now;
    this.db.exec(`CREATE TABLE IF NOT EXISTS context_budgets(
      chatId TEXT PRIMARY KEY, resource TEXT NOT NULL, policy TEXT NOT NULL, contextWindow INTEGER NOT NULL, usable INTEGER NOT NULL,
      warnAt INTEGER NOT NULL, compactAt INTEGER NOT NULL, keepRecent INTEGER NOT NULL, computed INTEGER NOT NULL)`);
  }

  forChat(
    chatId: string,
    resource: string,
    contextWindow: number | null | undefined,
    policy: BudgetPolicy = {},
    { persist = true }: { persist?: boolean } = {},
  ): ContextBudget | null {
    const budget = contextBudget(contextWindow, policy);
    if (!budget || !persist) return budget;
    const key = JSON.stringify(policy);
    const row = this.db.prepare('SELECT * FROM context_budgets WHERE chatId=?').get(chatId) as
      | ContextBudgetRow
      | undefined;
    if (
      row &&
      row.resource === resource &&
      row.policy === key &&
      row.contextWindow === contextWindow
    ) {
      return {
        contextWindow,
        usable: row.usable,
        warnAt: row.warnAt,
        compactAt: row.compactAt,
        keepRecent: row.keepRecent,
      } as ContextBudget;
    }
    this.db
      .prepare(`INSERT INTO context_budgets(chatId,resource,policy,contextWindow,usable,warnAt,compactAt,keepRecent,computed) VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(chatId) DO UPDATE SET resource=excluded.resource,policy=excluded.policy,contextWindow=excluded.contextWindow,usable=excluded.usable,
      warnAt=excluded.warnAt,compactAt=excluded.compactAt,keepRecent=excluded.keepRecent,computed=excluded.computed`)
      .run(
        chatId,
        resource,
        key,
        contextWindow!,
        budget.usable,
        budget.warnAt,
        budget.compactAt,
        budget.keepRecent,
        this.now(),
      );
    return budget;
  }
}

export const TRIGGERS: readonly CutTrigger[] = Object.freeze([
  'budget',
  'overflow',
  'manual',
  'warm_cache',
]);

export function chooseTrigger({
  overBudget = false,
  overflow = false,
  manual = false,
  warmCacheDue = false,
}: {
  overBudget?: boolean;
  overflow?: boolean;
  manual?: boolean;
  warmCacheDue?: boolean;
} = {}): CutTrigger | null {
  const facts = { budget: overBudget, overflow, manual, warm_cache: warmCacheDue };
  return TRIGGERS.find((trigger) => facts[trigger]) ?? null;
}

export const isWarmCacheDue = (
  budget: Pick<ContextBudget, 'warnAt'> | null | undefined,
  { lastInput = null, idleMs = 0 }: { lastInput?: number | null; idleMs?: number } = {},
): boolean =>
  Boolean(budget) &&
  lastInput !== null &&
  lastInput >= budget!.warnAt &&
  idleMs >= BUDGET.warmCacheIdleMs;

export function contextState({
  budget,
  lastInput = null,
  condensed = null,
}: {
  budget: Pick<ContextBudget, 'warnAt'> | null | undefined;
  lastInput?: number | null;
  condensed?: { entries: unknown; id: unknown } | null;
}): ContextState | null {
  if (budget && lastInput !== null && lastInput >= budget.warnAt) return { state: 'getting_long' };
  if (condensed)
    return { state: 'condensed', condensedEntries: condensed.entries, compactionId: condensed.id };
  return budget ? { state: 'settled' } : null;
}
