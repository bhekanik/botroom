export async function runInOrder<T>(
  items: readonly T[],
  run: (item: T) => Promise<unknown>,
): Promise<void> {
  await items.reduce<Promise<unknown> | undefined>(
    (previous, item) => (previous ? previous.then(() => run(item)) : run(item)),
    undefined,
  );
}
