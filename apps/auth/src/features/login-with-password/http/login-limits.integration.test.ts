import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { randomUUID } from "node:crypto";
import { ScryptPasswordHasher } from "../../../auth-core/password/scrypt-password-hasher";
import { ANONYMOUS_CONTEXT } from "../../../common/request-context";
import type { AuthDatabase } from "../../../db/client";
import { createTestApp, type TestApp } from "../../../testing/create-test-app";
import { createAuthTestDatabase, type AuthTestDatabase } from "../../../testing/sqlite-test-database";

const password = "Integration-password-42!";

/** Os limites do login, pelo HTTP, com o auth atras de um proxy de confianca: cada pessoa chega com o endereco dela. */
describe("limites do login por senha", () => {
  let database: AuthTestDatabase;
  let app: TestApp;
  let admin: AuthDatabase;
  let hash: string;

  beforeAll(async () => {
    database = await createAuthTestDatabase();
    admin = database.open();
    hash = await new ScryptPasswordHasher().hash(password);
    app = await createTestApp({ AUTH_DATABASE_PATH: database.path, AUTH_TRUSTED_PROXIES: "127.0.0.1" });
    await app.core.signingKeyService.ensureActive(new Date(), {
      correlationId: "limits", actorUserId: null, action: "key.created", targetType: "signing_key", targetId: null,
      result: "succeeded", reason: null, metadata: {}, context: ANONYMOUS_CONTEXT, occurredAt: new Date(),
    });
  });

  afterAll(async () => {
    await app?.close();
    await database?.close();
  });

  async function person(): Promise<string> {
    const id = randomUUID();
    const email = `${id}@example.test`;
    await admin.query(
      "INSERT INTO users (id,email,name,password_hash,status,created_at,updated_at) VALUES ($1,$2,'Ana',$3,'active',$4,$4)",
      [id, email, hash, new Date()],
    );
    return email;
  }

  async function login(email: string, from: string, secret = password): Promise<Response> {
    return fetch(`${app.url}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": from },
      body: JSON.stringify({ email, password: secret }),
    });
  }

  /** `times` erros seguidos; devolve os status. */
  async function miss(email: string, from: string, times: number): Promise<number[]> {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < times; attempt += 1) statuses.push((await login(email, from, "errada")).status);
    return statuses;
  }

  test("os erros num endereco travam so aquele par: a mesma pessoa em outro endereco e outra pessoa entram", async () => {
    const [ana, bia] = [await person(), await person()];
    expect(await miss(ana, "203.0.113.1", 5)).toEqual([401, 401, 401, 401, 401]);

    const blocked = await login(ana, "203.0.113.1");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await login(ana, "203.0.113.2")).status).toBe(201);
    expect((await login(bia, "203.0.113.1")).status).toBe(201);
  });

  test("entrar certo nao gasta o limite, e apaga os erros daquele endereco", async () => {
    const ana = await person();
    for (let round = 0; round < 3; round += 1) {
      expect(await miss(ana, "203.0.113.3", 4)).toEqual([401, 401, 401, 401]);
      expect((await login(ana, "203.0.113.3")).status).toBe(201);
    }
  });

  test("um ataque de muitos enderecos barra quem erra, e nao a senha certa de um endereco que nao errou", async () => {
    const ana = await person();
    // 13 enderecos com 4 erros: nenhum chega ao limite do par, e a soma passa de 50.
    for (let host = 1; host <= 13; host += 1) await miss(ana, `198.51.100.${host}`, 4);

    const attacker = await login(ana, "198.51.100.1");
    expect(attacker.status).toBe(429);
    expect(Number(attacker.headers.get("retry-after"))).toBeGreaterThan(0);
    // Um endereco novo tem uma tentativa: errada, a seguinte ja e recusada.
    expect(await miss(ana, "198.51.100.200", 2)).toEqual([401, 429]);
    expect((await login(ana, "203.0.113.4")).status).toBe(201);
    expect((await login(ana, "203.0.113.4")).status).toBe(201);
  });

  test("um endereco so nao enche o balde do e-mail: o recusado pelo par nao conta nele", async () => {
    const ana = await person();
    await miss(ana, "192.0.2.1", 60);
    expect(await miss(ana, "192.0.2.2", 1)).toEqual([401]);
    expect((await login(ana, "192.0.2.2")).status).toBe(201);
  });

  test("quem insiste no proprio e-mail ja barrado nao gasta o limite do endereco, que outras pessoas dividem", async () => {
    const [ana, bia] = [await person(), await person()];
    const statuses = await miss(ana, "203.0.113.4", 35);
    expect(statuses.slice(5)).toEqual(Array(30).fill(429));

    expect((await login(bia, "203.0.113.4")).status).toBe(201);
  });

  test("um IPv6 conta pela rede /64: trocar o fim do endereco nao abre um balde novo", async () => {
    const ana = await person();
    for (let host = 1; host <= 5; host += 1) await miss(ana, `2001:db8:0:1::${host}`, 1);

    expect((await login(ana, "2001:db8:0:1::99")).status).toBe(429);
    expect((await login(ana, "2001:db8:0:2::1")).status).toBe(201);
  });
});
