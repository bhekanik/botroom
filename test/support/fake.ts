export type DeepPartial<T> = unknown extends T
  ? T
  : T extends string | number | boolean | bigint | symbol | null | undefined
    ? T
    : T extends (...args: infer A) => infer R
      ? (...args: A) => PartialResult<R>
      : T extends readonly (infer E)[]
        ? readonly DeepPartial<E>[]
        : { [K in keyof T]?: DeepPartial<T[K]> };
type PartialResult<R> = R extends Promise<infer V> ? Promise<DeepPartial<V>> : DeepPartial<R>;

export function fake<T>(partial: DeepPartial<T>): T {
  return partial as T;
}
