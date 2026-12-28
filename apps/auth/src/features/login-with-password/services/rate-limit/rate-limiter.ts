export type RateLimitScope =
  | "password_email"
  | "password_email_address"
  | "password_ip"
  | "access_key_create"
  | "access_key_attempt"
  | "token_refresh"
  | "invite"
  | "share_link"
  | "machine_pairing";
export const RATE_LIMITER = "RATE_LIMITER";

export interface RateLimitHit {
  allowed: boolean;
  retryAfterSeconds: number;
  /** Quantas vezes a janela do sujeito ja contou, com esta. */
  hits: number;
}

export interface RateLimiter {
  hit(input: { scope: RateLimitScope; subject: string; limit: number; windowSeconds: number; now: Date }): Promise<RateLimitHit>;
  /** Esquece o que o sujeito contou. */
  clear(input: { scope: RateLimitScope; subject: string }): Promise<void>;
}
