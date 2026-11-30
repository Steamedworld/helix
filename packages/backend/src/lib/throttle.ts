/** Small in-memory fixed-window throttle (single-process Home; resets on restart by design). */
export class Throttle {
  private hits = new Map<string, { n: number; reset: number }>()
  constructor(private max: number, private windowMs: number) {}
  /** Count an attempt; returns false when the key is over its limit. */
  hit(key: string, now = Date.now()): boolean {
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.reset <= now) this.hits.delete(k)
    const cur = this.hits.get(key)
    if (!cur || cur.reset <= now) { this.hits.set(key, { n: 1, reset: now + this.windowMs }); return true }
    cur.n += 1
    return cur.n <= this.max
  }
  clear(key: string) { this.hits.delete(key) }
}
