/**
 * Small least-recently-used map. `onEvict` runs for every value that leaves the map
 * (evicted, replaced or deleted), e.g. to revoke an object URL.
 */
export class Lru<K, V> {
  private map = new Map<K, V>();
  private max: number;
  private onEvict?: (key: K, value: V) => void;
  constructor(max: number, onEvict?: (key: K, value: V) => void) {
    this.max = max;
    this.onEvict = onEvict;
  }
  get size() {
    return this.map.size;
  }
  has(key: K) {
    return this.map.has(key);
  }
  /** Returns the value and marks it as most recently used. */
  get(key: K): V | undefined {
    if (!this.map.has(key)) return undefined;
    const v = this.map.get(key) as V;
    this.map.delete(key);
    this.map.set(key, v);
    return v;
  }
  set(key: K, value: V) {
    if (this.map.has(key)) {
      const old = this.map.get(key) as V;
      this.map.delete(key);
      if (old !== value) this.onEvict?.(key, old);
    }
    this.map.set(key, value);
    while (this.map.size > this.max) {
      const [k, v] = this.map.entries().next().value as [K, V];
      this.map.delete(k);
      this.onEvict?.(k, v);
    }
  }
  delete(key: K) {
    if (!this.map.has(key)) return;
    const v = this.map.get(key) as V;
    this.map.delete(key);
    this.onEvict?.(key, v);
  }
}
