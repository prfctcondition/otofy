export interface LRUCacheOptions<V> {
  maxEntries: number;
  defaultTtlMs?: number;
  maxBytes?: number;
  getSize?: (value: V) => number;
  onEvict?: (key: string, value: V) => void;
}

interface InternalEntry<V> {
  value: V;
  expiresAt: number;
  bytes: number;
}

export class LRUCache<V> {
  private map = new Map<string, InternalEntry<V>>();
  private totalBytes = 0;
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;
  private readonly maxBytes: number;
  private readonly getSize?: (value: V) => number;
  private readonly onEvict?: (key: string, value: V) => void;

  constructor(options: LRUCacheOptions<V>) {
    this.maxEntries = Math.max(1, options.maxEntries);
    this.defaultTtlMs = options.defaultTtlMs ?? 0;
    this.maxBytes = options.maxBytes ?? Infinity;
    this.getSize = options.getSize;
    this.onEvict = options.onEvict;
  }

  get size(): number {
    return this.map.size;
  }

  get bytes(): number {
    return this.totalBytes;
  }

  get(key: string): V | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;

    if (entry.expiresAt > 0 && Date.now() > entry.expiresAt) {
      this.delete(key);
      return undefined;
    }

    // Refresh recency in Map
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, ttlMs?: number): void {
    if (this.map.has(key)) {
      this.delete(key);
    }

    const bytes = this.getSize ? this.getSize(value) : 0;
    if (bytes > this.maxBytes) {
      return;
    }

    const effectiveTtl = ttlMs ?? this.defaultTtlMs;
    const expiresAt = effectiveTtl > 0 ? Date.now() + effectiveTtl : 0;

    this.map.set(key, { value, expiresAt, bytes });
    this.totalBytes += bytes;

    this.evictIfNeeded();
  }

  delete(key: string): boolean {
    const entry = this.map.get(key);
    if (!entry) return false;
    this.map.delete(key);
    this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
    if (this.onEvict) {
      this.onEvict(key, entry.value);
    }
    return true;
  }

  clear(): void {
    if (this.onEvict) {
      for (const [key, entry] of this.map.entries()) {
        this.onEvict(key, entry.value);
      }
    }
    this.map.clear();
    this.totalBytes = 0;
  }

  private evictIfNeeded(): void {
    while (this.map.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      this.delete(oldestKey);
    }
  }
}
