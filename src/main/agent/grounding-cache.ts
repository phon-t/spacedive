/**
 * Bounded LRU grounding cache (inspired by DeskDive's xxhash LRU=4 cache & localdive's RadixCache).
 * Caches exact normalized (x, y) target coordinates keyed by a frame fingerprint + query label
 * so repeated lookups on an unchanged screen resolve instantaneously without extra grounding work.
 */

export interface CachedTarget {
  x: number; // 0..1000
  y: number; // 0..1000
  label: string;
  source: 'ui_tree' | 'pixel';
  cachedAt: number;
}

function fastDigest(input: string): string {
  // Lightweight FNV-1a 32-bit hash over evenly sampled chars (fast O(128) fingerprint).
  let hash = 0x811c9dc5;
  const len = input.length;
  const step = Math.max(1, Math.floor(len / 128));
  for (let i = 0; i < len; i += step) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  hash ^= len;
  return hash.toString(36);
}

export class GroundingCache {
  private readonly map = new Map<string, CachedTarget>();
  private lastFingerprint = '';

  constructor(private readonly maxEntries = 12) {}

  private buildKey(frameBase64: string, query: string): string {
    const fp = fastDigest(frameBase64);
    if (this.lastFingerprint && this.lastFingerprint !== fp) {
      // Screen changed meaningfully — keep cache fresh automatically.
      this.map.clear();
    }
    this.lastFingerprint = fp;
    return `${fp}::${query.trim().toLowerCase()}`;
  }

  get(frameBase64: string | undefined, query: string): CachedTarget | null {
    if (!frameBase64 || !query.trim()) return null;
    const key = this.buildKey(frameBase64, query);
    const hit = this.map.get(key);
    if (!hit) return null;
    // Refresh LRU order
    this.map.delete(key);
    this.map.set(key, hit);
    return hit;
  }

  set(frameBase64: string | undefined, query: string, target: Omit<CachedTarget, 'cachedAt'>): void {
    if (!frameBase64 || !query.trim()) return;
    const key = this.buildKey(frameBase64, query);
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, { ...target, cachedAt: Date.now() });
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  invalidate(): void {
    this.map.clear();
    this.lastFingerprint = '';
  }

  get size(): number {
    return this.map.size;
  }
}
