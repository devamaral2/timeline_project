import type { RateLimiter } from "../features/login-with-password/services/rate-limit/rate-limiter";

export class InMemoryRateLimiter implements RateLimiter {
  private readonly buckets = new Map<string, { hits: number; expires: number }>();

  async hit(input: Parameters<RateLimiter["hit"]>[0]) {
    const key = `${input.scope}\0${input.subject}`;
    const now = input.now.getTime();
    const old = this.buckets.get(key);
    const bucket = !old || old.expires <= now ? { hits: 1, expires: now + input.windowSeconds * 1000 } : { ...old, hits: old.hits + 1 };
    this.buckets.set(key, bucket);
    const allowed = bucket.hits <= input.limit;
    return { allowed, retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((bucket.expires - now) / 1000)), hits: bucket.hits };
  }

  async clear(input: Parameters<RateLimiter["clear"]>[0]) {
    this.buckets.delete(`${input.scope}\0${input.subject}`);
  }
}
