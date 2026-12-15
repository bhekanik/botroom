export function keyed<T>(
  items: readonly T[],
  identity: (item: T) => string,
): { key: string; item: T }[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const same = identity(item);
    const nth = seen.get(same) ?? 0;
    seen.set(same, nth + 1);
    return { key: `${same}:${nth}`, item };
  });
}
