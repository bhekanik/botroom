export interface ComputerStateChange {
  fields: string[];
  billed: number;
}

type Json = Record<string, unknown>;
type Computer = Json & { id?: unknown };

const isObject = (value: unknown): value is Json =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const grew = (a: unknown, b: unknown) =>
  typeof (a ?? 0) === 'number' && typeof b === 'number' && b >= ((a ?? 0) as number);
const counter = (value: unknown) => typeof (value ?? 0) === 'number';

function changedKeys(a: Json, b: Json): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
    (key) => !same(a[key], b[key]),
  );
}

function computersOf(state: Json): Computer[] | null {
  return Array.isArray(state.computers) && state.computers.every(isObject)
    ? (state.computers as Computer[])
    : null;
}

export function computerStateChange(before: string, after: string): ComputerStateChange {
  const was = JSON.parse(before) as unknown,
    now = JSON.parse(after) as unknown;
  if (!isObject(was) || !isObject(now)) return { fields: ['data'], billed: 0 };
  const old = computersOf(was),
    next = computersOf(now);
  if (
    !old ||
    !next ||
    !same(
      old.map((c) => c.id),
      next.map((c) => c.id),
    )
  )
    return { fields: ['computers'], billed: 0 };
  const fields = new Set<string>();
  const roots = new Set<unknown>();
  let running = 0,
    billed = 0;
  old.forEach((computer, index) => {
    const current = next[index]!;
    const counts =
      computer.state === 'running' &&
      current.state === 'running' &&
      grew(computer.activeSince, current.activeSince) &&
      typeof computer.activeSince === 'number';
    if (counts) {
      running += 1;
      roots.add(computer.rootId);
    }
    for (const key of changedKeys(computer, current)) {
      const accounting =
        counts &&
        (key === 'activeSince' ||
          (key === 'unbilledMs' && counter(computer[key]) && counter(current[key])) ||
          (key === 'billed' && grew(computer[key], current[key])));
      if (!accounting) fields.add(`computers.${key}`);
      else if (key === 'billed') billed += Number(current[key] ?? 0) - Number(computer[key] ?? 0);
    }
  });
  for (const key of changedKeys(was, now)) {
    if (key === 'computers') continue;
    if (key === 'spentMs' && running && grew(was[key], now[key])) continue;
    if (key === 'roots' && isObject(was.roots) && isObject(now.roots)) {
      for (const id of changedKeys(was.roots, now.roots)) {
        const root = was.roots[id],
          current = now.roots[id];
        if (!isObject(root) || !isObject(current)) fields.add('roots');
        else
          for (const field of changedKeys(root, current))
            if (field !== 'usedMs' || !roots.has(id) || !grew(root[field], current[field]))
              fields.add(`roots.${field}`);
      }
      continue;
    }
    fields.add(key);
  }
  return { fields: [...fields].sort(), billed };
}
