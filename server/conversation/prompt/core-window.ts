export const CORE_IDLE_MS = 30 * 60_000;
const KEPT_WINDOWS = 256;

export type CoreSections = { about_you: string | null; constraints: string | null };

export type CoreBasis = {
  account: string | null;
  prefix: string;
  cuts: number;
  day: string;
  aboutYouUsed: boolean;
  constraintsAllowed: boolean;
  aboutYouChanges: number;
  aboutYouHere: number;
  peopleChanges?: string;
  rules: string;
};

type Window = { basis: CoreBasis; sections: CoreSections; touched: number; runId: string | null };

const closesNow = (held: CoreBasis, now: CoreBasis) =>
  held.account !== now.account ||
  held.prefix !== now.prefix ||
  held.cuts !== now.cuts ||
  held.day !== now.day ||
  held.aboutYouUsed !== now.aboutYouUsed ||
  held.constraintsAllowed !== now.constraintsAllowed ||
  held.aboutYouChanges !== now.aboutYouChanges ||
  (held.peopleChanges ?? '') !== (now.peopleChanges ?? '');

const closesAtNextTurn = (held: CoreBasis, now: CoreBasis) =>
  held.aboutYouHere !== now.aboutYouHere || held.rules !== now.rules;

export function createCoreWindows() {
  const windows = new Map<string, Window>();

  function evict(at: number) {
    if (windows.size <= KEPT_WINDOWS) return;
    for (const [chatId, held] of windows)
      if (at - held.touched >= CORE_IDLE_MS) windows.delete(chatId);
  }

  return {
    frozen(
      chatId: string,
      runId: string | null,
      at: number,
      basis: CoreBasis,
      assemble: () => CoreSections,
    ): CoreSections {
      const held = windows.get(chatId);
      const open =
        held &&
        at - held.touched < CORE_IDLE_MS &&
        !closesNow(held.basis, basis) &&
        (held.runId === runId || !closesAtNextTurn(held.basis, basis));
      if (held && open) {
        held.touched = at;
        held.runId = runId;
        return held.sections;
      }
      const sections = assemble();
      windows.set(chatId, { basis, sections, touched: at, runId });
      evict(at);
      return sections;
    },
    forget(chatId: string) {
      windows.delete(chatId);
    },
  };
}
