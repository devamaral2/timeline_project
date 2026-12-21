import { generateKeyPairSync, sign } from "node:crypto";
import { AUTH_BOX_REQUEST_TYPE, BOX_REQUEST_AUDIENCE, BOX_REQUEST_HEADER } from "@repo/runtime/auth-box-request";
import { afterEach, describe, expect, it } from "vitest";
import { createBoxControllerServer } from "./server";
import { FakeComputerHost } from "./testing/fake-computer-host";

const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const service of open.splice(0)) await service.close();
});

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const keys = { publicKeyFor: async (kid: string) => (kid === "k1" ? publicKey.export({ format: "jwk" }) : null) };
const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const signed = (op: string, userId = "user-a") => {
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: userId, op, aud: BOX_REQUEST_AUDIENCE, iat: now - 1, exp: now + 30, jti: "j" };
  const input = `${part({ alg: "EdDSA", typ: AUTH_BOX_REQUEST_TYPE, kid: "k1" })}.${part(payload)}`;
  return `${input}.${sign(null, Buffer.from(input), privateKey).toString("base64url")}`;
};

async function start() {
  const host = new FakeComputerHost();
  const logs: string[] = [];
  const service = createBoxControllerServer({ authKeys: keys, computers: host, revision: "rev-1", log: (message) => logs.push(message) });
  open.push(service);
  return { url: `http://127.0.0.1:${await service.listen()}`, host, logs };
}

const post = (url: string, operation: string, body: unknown, userId = "user-a") =>
  fetch(`${url}/v1/boxes/${operation}`, {
    method: "POST",
    headers: { "content-type": "application/json", [BOX_REQUEST_HEADER]: signed(operation, userId) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const answer = async (response: Response) => [response.status, await response.json()];

describe("o servidor do controlador", () => {
  it("com o pedido assinado pelo auth atende as cinco operacoes do contrato", async () => {
    const { url, host } = await start();
    const user = { userId: "user-a" };

    expect(await answer(await post(url, "address", user))).toEqual([200, { ok: true, address: null }]);
    expect(await answer(await post(url, "ensure", user))).toEqual([200, { ok: true, address: "http://fake/user-a", power: "off" }]);
    expect(await answer(await post(url, "wake", user))).toEqual([200, { ok: true, address: "http://fake/user-a" }]);
    expect(host.computers.get("user-a")?.on).toBe(true);
    expect(await answer(await post(url, "pause", user))).toEqual([200, { ok: true }]);
    expect(host.computers.get("user-a")?.on).toBe(false);
    expect(await answer(await post(url, "address", user))).toEqual([200, { ok: true, address: "http://fake/user-a" }]);
    expect(await answer(await post(url, "delete", user))).toEqual([200, { ok: true }]);
    expect(host.computers.size).toBe(0);
  });

  it("sem assinatura, com GET ou com uma operacao que nao existe: nada muda", async () => {
    const { url, host } = await start();

    expect((await fetch(`${url}/v1/boxes/wake`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: "user-a" }) })).status).toBe(401);
    expect((await fetch(`${url}/v1/boxes/wake`, { headers: { [BOX_REQUEST_HEADER]: signed("wake") } })).status).toBe(405);
    for (const operation of ["list", "constructor", "toString", ""]) expect((await post(url, operation, { userId: "user-a" })).status).toBe(404);
    expect(host.computers.size).toBe(0);
  });

  it("recusa um id vazio, com espaco, quebra de linha ou longo demais, e corpo que nao e JSON", async () => {
    const { url, host } = await start();

    for (const userId of ["", "a b", "a\nb", "a".repeat(129), 42]) {
      // A assinatura precisa cobrir o mesmo id do corpo para chegar a validacao do corpo.
      const body = { userId };
      const response = await fetch(`${url}/v1/boxes/wake`, { method: "POST", headers: { "content-type": "application/json", [BOX_REQUEST_HEADER]: signed("wake", typeof userId === "string" ? userId : "") }, body: JSON.stringify(body) });
      if (typeof userId === "string" && userId !== "" && /^[\x21-\x7e]{1,128}$/.test(userId)) expect(response.status).toBe(400);
      else expect([400, 403]).toContain(response.status);
    }
    const badJson = await fetch(`${url}/v1/boxes/wake`, { method: "POST", headers: { "content-type": "application/json", [BOX_REQUEST_HEADER]: signed("wake") }, body: "nao e json" });
    expect(badJson.status).toBe(400);
    expect(host.computers.size).toBe(0);
  });

  it("uma falha do lugar vira 502 sem detalhe, o log diz a operacao, e o /health e aberto", async () => {
    const { url, host, logs } = await start();
    host.broken = true;

    expect(await answer(await post(url, "wake", { userId: "user-a" }))).toEqual([502, { error: "computer_host_failed" }]);
    expect(logs.at(-1)).toContain("wake");
    expect((await fetch(`${url}/health`)).status).toBe(200);
  });

  it("o /health diz a revisao da configuracao dos computadores", async () => {
    const { url } = await start();

    expect(await answer(await fetch(`${url}/health`))).toEqual([200, { ok: true, revision: "rev-1" }]);
  });
});
