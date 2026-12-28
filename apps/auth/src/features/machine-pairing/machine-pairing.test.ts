import { DEVICE_KEY_PREFIX, type MachinePairingDto, type PairedMachineDto } from "@repo/contracts/device-key";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Clock } from "../../common/clock";
import { SECURITY_POLICY } from "../../config/security-policy";
import { type Person, seedPerson, signIn } from "../../testing/access-key-fixtures";
import { forwardedBadge } from "../../testing/badges";
import { createTestApp, type TestApp } from "../../testing/create-test-app";
import { type FakeHttpServer, startFakeHttpServer } from "../../testing/fake-http-server";

const MACHINE = "3f0c2b7a-1d2e-4f5a-8b9c-0d1e2f3a4b5c";
const OTHER_MACHINE = "9b1d4c3e-5a6f-4b7c-9d8e-1f2a3b4c5d6e";

class MovingClock implements Clock {
  private ahead = 0;
  now(): Date {
    return new Date(Date.now() + this.ahead);
  }
  advance(seconds: number): void {
    this.ahead += seconds * 1000;
  }
}

describe("o programa dos modelos entra na conta por um código (ADR 0100)", () => {
  let upstream: FakeHttpServer;
  let app: TestApp;
  let clock: MovingClock;
  let ana: Person;
  let bruno: Person;

  beforeEach(async () => {
    clock = new MovingClock();
    upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
    app = await createTestApp({ API_SERVICE_URL: upstream.url }, { ensureSigningKey: true, clock });
    ana = await signIn(app, await seedPerson(app.core.database, "ana"));
    bruno = await signIn(app, await seedPerson(app.core.database, "bruno"));
  });

  afterEach(async () => {
    await app.close();
    await upstream.close();
  });

  const call = (path: string, bearer?: string, init: { method?: string; body?: unknown } = {}) =>
    fetch(`${app.url}${path}`, {
      method: init.method ?? "GET",
      headers: { ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...(init.body === undefined ? {} : { "content-type": "application/json" }) },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });

  const openPairing = async (person: Person): Promise<MachinePairingDto> => {
    const response = await call("/auth/machine-pairings", person.accessToken, { method: "POST" });
    expect(response.status).toBe(201);
    return (await response.json()) as MachinePairingDto;
  };
  const pair = (code: string, machineId = MACHINE, name = "pc (modelos)") =>
    call("/auth/machine-pairings/pair", undefined, { method: "POST", body: { code, machineId, name } });
  const paired = async (person: Person, machineId = MACHINE): Promise<string> => {
    const response = await pair((await openPairing(person)).code, machineId);
    expect(response.status).toBe(201);
    return ((await response.json()) as PairedMachineDto).key;
  };
  const report = (key: string, machineId = MACHINE) => call(`/api/local-models/${machineId}`, key, { method: "PUT", body: {} });

  it("troca o código por uma chave que chega à API como a dona, com a permissão do programa", async () => {
    const key = await paired(ana);
    expect(key.startsWith(DEVICE_KEY_PREFIX)).toBe(true);
    expect((await report(key)).status).toBe(200);
    expect(await forwardedBadge(upstream.requests[0], app.core.signingKeyService)).toMatchObject({ userId: ana.id, credential: "device-key", permission: "local-models:run" });
  });

  it("o código vale uma vez só", async () => {
    const { code } = await openPairing(ana);
    expect((await pair(code)).status).toBe(201);
    expect((await pair(code, OTHER_MACHINE)).status).toBe(401);
  });

  it("um código novo tira o anterior, e o vencido não vale", async () => {
    const first = await openPairing(ana);
    const second = await openPairing(ana);
    expect((await pair(first.code)).status).toBe(401);
    clock.advance(SECURITY_POLICY.machinePairingTtlSeconds + 1);
    expect((await pair(second.code)).status).toBe(401);
  });

  it("dois pedidos ao mesmo tempo com o mesmo código: só um recebe a chave", async () => {
    const { code } = await openPairing(ana);
    const statuses = (await Promise.all([pair(code), pair(code, OTHER_MACHINE)])).map((response) => response.status);
    expect(statuses.sort()).toEqual([201, 401]);
  });

  it("não mostra nem grava o código ou a chave em claro", async () => {
    const { code } = await openPairing(ana);
    const pending = await app.core.database.query<{ code_hash: string }>("SELECT code_hash FROM machine_pairings", []);
    expect(pending.rows).toHaveLength(1);
    expect(pending.rows[0]?.code_hash).not.toContain(code);
    const { key } = (await (await pair(code)).json()) as PairedMachineDto;
    const stored = await app.core.database.query("SELECT * FROM device_keys", []);
    const audit = await app.core.database.query<{ action: string }>("SELECT * FROM audit_log WHERE target_type='device_key'", []);
    expect(audit.rows.map((row) => row.action)).toEqual(["device_key.issued"]);
    for (const secret of [code, key]) expect(JSON.stringify([stored.rows, audit.rows])).not.toContain(secret);
  });

  it("pedir o código exige sessão: nem sem credencial, nem com a própria chave", async () => {
    const key = await paired(ana);
    expect((await call("/auth/machine-pairings", undefined, { method: "POST" })).status).toBe(401);
    expect((await call("/auth/machine-pairings", key, { method: "POST" })).status).toBe(401);
  });

  it("a chave só abre as rotas do computador dela", async () => {
    const key = await paired(ana);
    expect((await report(key, OTHER_MACHINE)).status).toBe(403);
    expect((await call("/api/transcription-worker/next", key)).status).toBe(403);
    for (const path of ["/api/local-models", "/api/tasks", "/api/ai/machines", `/api/ai/machines/${MACHINE}`, "/api/requests", "/auth/me"]) {
      expect((await call(path, key)).status, path).toBe(401);
    }
    expect(upstream.requests).toHaveLength(0);
  });

  it("a sessão não abre as rotas do programa", async () => {
    expect((await report(ana.accessToken)).status).toBe(401);
  });

  it("ligar de novo o mesmo computador tira a chave anterior; a de outro computador e a de outra pessoa ficam", async () => {
    const first = await paired(ana);
    const elsewhere = await paired(ana, OTHER_MACHINE);
    const foreign = await paired(bruno);
    const second = await paired(ana);
    expect((await report(first)).status).toBe(401);
    expect((await report(second)).status).toBe(200);
    expect((await report(elsewhere, OTHER_MACHINE)).status).toBe(200);
    expect((await report(foreign)).status).toBe(200);
  });

  it("remover o computador no web tira a entrada do programa, e só a da própria pessoa", async () => {
    const key = await paired(ana);
    expect((await call(`/api/ai/machines/${MACHINE}`, bruno.accessToken, { method: "DELETE" })).status).toBe(200);
    expect((await report(key)).status).toBe(200);
    // O mesmo id com uma letra escrita como escape e o mesmo computador para a API.
    expect((await call(`/api/ai/machines/%33${MACHINE.slice(1)}`, ana.accessToken, { method: "DELETE" })).status).toBe(200);
    expect((await report(key)).status).toBe(401);
  });

  it("recusa corpo com campo a mais, computador inválido e nome fora da regra", async () => {
    const { code } = await openPairing(ana);
    const good = { code, machineId: MACHINE, name: "pc" };
    for (const body of [{}, { ...good, userId: bruno.id }, { ...good, machineId: "pc" }, { ...good, machineId: MACHINE.toUpperCase() }, { ...good, name: "/home/ana" }, { ...good, code: "x" }]) {
      expect((await call("/auth/machine-pairings/pair", undefined, { method: "POST", body })).status, JSON.stringify(body)).toBe(400);
    }
    expect((await pair(code)).status).toBe(201);
  });

  it("depois de muitos códigos ruins, o endereço espera", async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 40; attempt += 1) statuses.push((await pair(`codigo-que-nao-existe-${attempt}`)).status);
    expect(statuses[0]).toBe(401);
    expect(statuses.at(-1)).toBe(429);
  });
});
