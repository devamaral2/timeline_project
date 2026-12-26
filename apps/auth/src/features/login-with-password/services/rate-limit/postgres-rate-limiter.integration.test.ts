import { afterEach, expect, it } from "vitest";
import { rateLimitSubjectHash } from "./rate-limit-key";
import { PostgresRateLimiter } from "./postgres-rate-limiter";
import { createAuthTestDatabase, type AuthTestDatabase } from "../../../../testing/sqlite-test-database";

let fixture: AuthTestDatabase | undefined;
afterEach(async () => { await fixture?.close(); fixture = undefined; });

it("derives a scoped non-reversible rate limit subject hash", () => {
  const key = Buffer.alloc(32, 7);
  expect(rateLimitSubjectHash(key, "password_email", "a@example.test"))
    .not.toBe(rateLimitSubjectHash(key, "password_ip", "a@example.test"));
});

it("counts concurrent hits atomically and resets exactly at the window boundary", async () => {
  fixture = await createAuthTestDatabase();
  const limiter = new PostgresRateLimiter(fixture.open(), Buffer.alloc(32, 3)); const start = new Date("2026-09-01T00:00:00.000Z");
  const hits = await Promise.all(Array.from({ length: 3 }, () => limiter.hit({ scope: "password_email", subject: "user@example.test", limit: 2, windowSeconds: 60, now: start })));
  expect(hits.filter(({ allowed }) => allowed)).toHaveLength(2);
  expect(hits.find(({ allowed }) => !allowed)?.retryAfterSeconds).toBe(60);
  await expect(limiter.hit({ scope: "password_email", subject: "user@example.test", limit: 2, windowSeconds: 60, now: new Date(start.getTime() + 60_000) })).resolves.toEqual({ allowed: true, retryAfterSeconds: 0, hits: 1 });
});

it("says how many hits the window has, and forgets a subject on request", async () => {
  fixture = await createAuthTestDatabase();
  const limiter = new PostgresRateLimiter(fixture.open(), Buffer.alloc(32, 3));
  const input = { scope: "password_email_address", subject: "user@example.test\u0000203.0.113.1", limit: 5, windowSeconds: 60, now: new Date("2026-09-01T00:00:00.000Z") } as const;
  expect((await limiter.hit(input)).hits).toBe(1);
  expect((await limiter.hit(input)).hits).toBe(2);

  await limiter.clear(input);

  expect((await limiter.hit(input)).hits).toBe(1);
});
