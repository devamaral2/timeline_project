import { afterEach, expect, it } from "vitest";
import { ShareLinkRepository } from "../../auth-core/persistence/share-link.repository";
import { AuthenticationFailedError } from "../../common/errors";
import { CryptoSecretGenerator } from "../../common/secret-generator";
import type { AuthDatabase } from "../../db/client";
import { InMemoryRateLimiter } from "../../testing/in-memory-rate-limiter";
import { createAuthTestDatabase, describeWithDatabase, type AuthTestDatabase } from "../../testing/sqlite-test-database";
import { ManageShareLinkUseCase, ResolveShareLinkUseCase } from "./usecases/share-link.usecases";

let fixture: AuthTestDatabase | undefined;
let database: AuthDatabase | undefined;
afterEach(async () => {
  await database?.close(); database = undefined;
  await fixture?.close(); fixture = undefined;
});

const now = new Date("2026-11-29T12:00:00.000Z");
const context = { correlationId: "test", ipAddress: null, userAgent: null };
const actor = { userId: "user", sessionId: "session", roles: [], permissions: [], denies: [], amr: ["pwd" as const], authTime: 0 };

async function setup() {
  fixture = await createAuthTestDatabase();
  database = fixture.open();
  await database.query("INSERT INTO users(id,email,name,password_hash,status,created_at,updated_at) VALUES('user','user@example.test','User','scrypt$hash','active',$1,$1)", [now]);
  const links = new ShareLinkRepository(database);
  const manage = new ManageShareLinkUseCase(
    { currentUser: async () => ({ userId: "user", email: "", name: "User", sessionId: "session", roles: [], permissions: [], denies: [] }) },
    links,
    { now: () => now },
    new CryptoSecretGenerator(),
  );
  return { db: database, manage, resolve: new ResolveShareLinkUseCase(links, new InMemoryRateLimiter(), { now: () => now }) };
}

describeWithDatabase("link da agenda", () => {
  it("gera um segredo que diz de quem é, guardando só o hash", async () => {
    const { db, manage, resolve } = await setup();
    await expect(manage.status(actor)).resolves.toEqual({ link: null });

    const { token } = await manage.create(actor, context);

    await expect(resolve.execute(token, context)).resolves.toEqual({ userId: "user", name: "User" });
    await expect(manage.status(actor)).resolves.toEqual({ link: { createdAt: now.toISOString() } });
    const stored = await db.query("SELECT * FROM share_links");
    const audit = await db.query("SELECT * FROM audit_log");
    expect(JSON.stringify([stored.rows, audit.rows])).not.toContain(token);
  });

  it("o link novo invalida o anterior, e revogar fecha o acesso", async () => {
    const { db, manage, resolve } = await setup();
    const first = await manage.create(actor, context);
    const second = await manage.create(actor, context);

    await expect(resolve.execute(first.token, context)).rejects.toThrow(AuthenticationFailedError);
    await expect(resolve.execute(second.token, context)).resolves.toMatchObject({ userId: "user" });

    await manage.revoke(actor, context);
    await expect(resolve.execute(second.token, context)).rejects.toThrow(AuthenticationFailedError);
    await expect(manage.status(actor)).resolves.toEqual({ link: null });
    const audit = await db.query<{ action: string }>("SELECT action FROM audit_log ORDER BY action");
    expect(audit.rows.map((row) => row.action)).toEqual([
      "share_link.created", "share_link.created", "share_link.revoked", "share_link.revoked",
    ]);
  });

  it("desativar o dono fecha o link", async () => {
    const { db, manage, resolve } = await setup();
    const { token } = await manage.create(actor, context);
    await db.query("UPDATE users SET status='suspended' WHERE id='user'");
    await expect(resolve.execute(token, context)).rejects.toThrow(AuthenticationFailedError);
  });
});
