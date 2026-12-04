import { ProviderError } from './providers/types'

/** Bounded concurrency with a capped wait queue: overload fails fast ("busy") instead of piling up. */
export class Gate {
  private active = 0
  private waiters: Array<() => void> = []
  constructor(private readonly max: number, private readonly maxQueue: number) {}
  get load(): { active: number; queued: number } { return { active: this.active, queued: this.waiters.length } }
  async run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (this.active >= this.max) {
      if (this.waiters.length >= this.maxQueue) throw new ProviderError('busy', 'Intelligence provider is busy')
      await new Promise<void>((resolve, reject) => {
        const w = () => resolve()
        this.waiters.push(w)
        signal?.addEventListener('abort', () => {
          const i = this.waiters.indexOf(w)
          if (i >= 0) { this.waiters.splice(i, 1); reject(new ProviderError('cancelled', 'Cancelled')) }
        }, { once: true })
      })
    }
    this.active++
    try { return await fn() } finally {
      this.active--
      this.waiters.shift()?.()
    }
  }
}

/** Opens after consecutive failures; while open callers skip the provider (lexical fallback). */
export class Breaker {
  private failures = 0
  private openUntil = 0
  private backoff = 15_000
  constructor(private readonly threshold = 3, private readonly now: () => number = Date.now) {}
  get isOpen(): boolean { return this.now() < this.openUntil }
  get state(): { open: boolean; failures: number; retryInMs: number } { return { open: this.isOpen, failures: this.failures, retryInMs: Math.max(0, this.openUntil - this.now()) } }
  success(): void { this.failures = 0; this.backoff = 15_000; this.openUntil = 0 }
  failure(): void {
    this.failures++
    if (this.failures >= this.threshold) { this.openUntil = this.now() + this.backoff; this.backoff = Math.min(this.backoff * 2, 300_000) }
  }
  reset(): void { this.success() }
}

/** Yield to the event loop so long scans never starve request handling. */
export const yieldLoop = (): Promise<void> => new Promise((r) => setImmediate(r))
