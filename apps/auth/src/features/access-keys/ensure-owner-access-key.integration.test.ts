import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AccessKeyRepository } from "../../auth-core/persistence/access-key.repository";
import { PostgresUserRepository } from "../../auth-core/persistence/postgres-user.repository";
import { SystemClock } from "../../common/clock";
import { CryptoSecretGenerator } from "../../common/secret-generator";
import { seedPerson, type SeededPerson } from "../../testing/access-key-fixtures";
import { createTestApp, type TestApp } from "../../testing/create-test-app";
import { startFakeHttpServer, type FakeHttpServer } from "../../testing/fake-http-server";
import { EnsureOwnerAccessKeyUseCase } from "./usecases/ensure-owner-access-key.usecase";

/**
 * A chave de acesso do dono da maquina de uma worktree (ADR 0037): o provisionamento cria uma para o admin dela, ou reaproveita a
 * que ja esta no `.env.local` quando ainda vale para ele. Reaproveitar nao gera chave nova nem mostra a chave.
 */
describe("a chave de acesso do dono da maquina", () => {
  let upstream: FakeHttpServer;
  let app: TestApp;
  let admin: SeededPerson;
  let other: SeededPerson;
  let keys: AccessKeyRepository;
  let ensure: EnsureOwnerAccessKeyUseCase;
  const context = { correlationId: "owner-key-test", ipAddress: null, userAgent: null };

  beforeEach(async () => {
    upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
    app = await createTestApp({ API_SERVICE_URL: upstream.url }, { ensureSigningKey: true });
    admin = await seedPerson(app.core.database, "admin", ["admin"]);
    other = await seedPerson(app.core.database, "outra");
    keys = new AccessKeyRepository(app.core.database);
    ensure = new EnsureOwnerAccessKeyUseCase(new PostgresUserRepository(app.core.database), keys, new SystemClock(), new CryptoSecretGenerator());
  });

  afterEach(async () => {
    await app.close();
    await upstream.close();
  });

  const ownerOf = async (key: string) => (await app.core.authenticateAccessKey.execute(key, context)).userId;

  it("cria uma chave de acesso para o admin quando a maquina nao tem nenhuma, e a chave vale para ele", async () => {
    const result = await ensure.execute({ email: admin.email, context });

    expect(result).toMatchObject({ status: "issued", userId: admin.id });
    if (result.status !== "issued") throw new Error("esperava uma chave nova");
    expect(result.key).toMatch(/^bak_/);
    expect(await ownerOf(result.key)).toBe(admin.id);
    expect((await keys.listOf(admin.id)).map((key) => key.name)).toEqual(["dono da maquina"]);
  });

  it("reaproveita a chave guardada enquanto ela vale para o admin: nenhuma chave nova, e a chave nao volta", async () => {
    const first = await ensure.execute({ email: admin.email, context });
    if (first.status !== "issued") throw new Error("esperava uma chave nova");

    const again = await ensure.execute({ email: admin.email, current: first.key, context });

    expect(again).toEqual({ status: "reused", userId: admin.id });
    expect(await keys.listOf(admin.id)).toHaveLength(1);
  });

  it("cria outra quando a guardada foi revogada, venceu, e de outra pessoa ou nem e uma chave de acesso", async () => {
    const first = await ensure.execute({ email: admin.email, context });
    if (first.status !== "issued") throw new Error("esperava uma chave nova");
    const [record] = await keys.listOf(admin.id);
    await keys.revoke({ id: String(record?.id), userId: admin.id, now: new Date(), context });
    const foreign = await ensure.execute({ email: other.email, context });
    if (foreign.status !== "issued") throw new Error("esperava uma chave nova");

    for (const current of [first.key, foreign.key, "bdk_chave-de-dispositivo", "lixo", ""]) {
      const result = await ensure.execute({ email: admin.email, current, context });

      expect(result.status, current).toBe("issued");
      if (result.status === "issued") expect(await ownerOf(result.key)).toBe(admin.id);
    }
  });

  it("recusa quem nao existe ou nao pode entrar, sem criar chave", async () => {
    await expect(ensure.execute({ email: "ninguem@example.test", context })).rejects.toThrow("active user not found");
    await app.core.database.query("UPDATE users SET status = 'suspended' WHERE id = $1", [other.id]);
    await expect(ensure.execute({ email: other.email, context })).rejects.toThrow("active user not found");
    expect(await keys.listOf(other.id)).toEqual([]);
  });
});
