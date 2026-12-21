export type RateLimitScope = "password_email" | "password_ip" | "access_key_create" | "access_key_attempt";
export const RATE_LIMITER = "RATE_LIMITER";
export interface RateLimiter { hit(input: { scope: RateLimitScope; subject: string; limit: number; windowSeconds: number; now: Date }): Promise<{ allowed: boolean; retryAfterSeconds: number }>; }
