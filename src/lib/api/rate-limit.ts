import { ApiError } from "./errors";

/**
 * Token-bucket rate limiter, in process memory (decision R-25). Best effort on serverless: each instance keeps its own
 * counters, so this stops accidental loops and casual abuse, not a distributed attack. A production system would use
 * a shared store; that is documented as a known limit.
 */
export interface Limit {
  /** bucket size and refill window */
  max: number;
  perSeconds: number;
}

export class RateLimiter {
  private buckets = new Map<string, { tokens: number; at: number }>();
  constructor(private now: () => number = Date.now, private maxKeys = 10_000) {}

  /** Returns seconds to wait (0 when allowed). */
  take(key: string, limit: Limit): number {
    const t = this.now();
    const refillPerMs = limit.max / (limit.perSeconds * 1000);
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= this.maxKeys) this.evict(t);
      b = { tokens: limit.max, at: t };
    } else {
      b.tokens = Math.min(limit.max, b.tokens + (t - b.at) * refillPerMs);
      b.at = t;
    }
    if (b.tokens >= 1) {
      b.tokens -= 1;
      this.buckets.set(key, b);
      return 0;
    }
    this.buckets.set(key, b);
    return Math.max(1, Math.ceil((1 - b.tokens) / refillPerMs / 1000));
  }

  private evict(t: number) {
    // Drop the oldest quarter so memory stays bounded under key-spraying.
    const entries = [...this.buckets.entries()].sort((a, b) => a[1].at - b[1].at);
    for (const [k] of entries.slice(0, Math.ceil(entries.length / 4))) this.buckets.delete(k);
    void t;
  }

  check(key: string, limit: Limit): void {
    const wait = this.take(key, limit);
    if (wait > 0) throw new ApiError("rate_limited", 429, "You are going too fast. Try again in a moment.", undefined, { retry_after: wait }, { "Retry-After": String(wait) });
  }
}

/** Limits per blueprint/plan §21.1. */
export const LIMITS = {
  ask: { max: 10, perSeconds: 60 },
  holds: { max: 20, perSeconds: 60 },
  orders: { max: 10, perSeconds: 60 },
  plans: { max: 10, perSeconds: 60 },
  token: { max: 12, perSeconds: 60 },
  checkin: { max: 120, perSeconds: 60 },
  login: { max: 10, perSeconds: 60 },
} as const satisfies Record<string, Limit>;

export const defaultLimiter = new RateLimiter();
