const TRACKED_RUNS = 500;

export class Lru<Value> {
  declare limit: number;
  declare ttl: number;
  declare now: () => number;
  declare map: Map<string, { value: Value; expires: number }>;
  constructor(limit: number, ttl: number, now: () => number) {
    this.limit = limit;
    this.ttl = ttl;
    this.now = now;
    this.map = new Map();
  }
  get(key: string) {
    const hit = this.map.get(key);
    if (!hit) return null;
    this.map.delete(key);
    if (hit.expires <= this.now()) return null;
    this.map.set(key, hit);
    return hit.value;
  }
  set(key: string, value: Value) {
    this.map.delete(key);
    this.map.set(key, { value, expires: this.now() + this.ttl });
    while (this.map.size > this.limit) this.map.delete(this.map.keys().next().value!);
  }
  drop(prefix: string) {
    for (const key of [...this.map.keys()]) if (key.startsWith(prefix)) this.map.delete(key);
  }
}
export function bounded<Key, Value>(
  map: Map<Key, Value>,
  key: Key,
  create: () => Value,
  limit = TRACKED_RUNS,
): Value {
  let value = map.get(key);
  if (value === undefined) {
    value = create();
    map.set(key, value);
    while (map.size > limit) map.delete(map.keys().next().value!);
  }
  return value;
}
