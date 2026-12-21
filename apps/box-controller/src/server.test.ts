import { afterEach, describe, expect, it } from "vitest";
import { createBoxControllerServer } from "./server";
import { FakeComputerHost } from "./testing/fake-computer-host";

const TOKEN = "t".repeat(40);
const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const service of open.splice(0)) await service.close();
});

async function start() {
  const host = new FakeComputerHost();
  const logs: string[] = [];
  const service = createBoxControllerServer({ token: TOKEN, computers: host, revision: "rev-1", log: (message) => logs.push(message) });
  open.push(service);
  return { url: `http://127.0.0.1:${await service.listen()}`, host, logs };
}

// `null` manda sem cabecalho (um `undefined` cairia no padrao e mandaria o token certo).
const post = (url: string, operation: string, body: unknown, token: string | null = TOKEN) =>
  fetch(`${url}/v1/boxes/${operation}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const answer = async (response: Response) => [response.status, await response.json()];

describe("o servidor do controlador", () => {
  it("com o token do auth atende as cinco operacoes do contrato", async () => {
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

  it("sem token, com outro token, com GET ou com uma operacao que nao existe: nada muda", async () => {
    const { url, host } = await start();

    expect((await post(url, "wake", { userId: "user-a" }, null)).status).toBe(401);
    expect((await post(url, "wake", { userId: "user-a" }, "x".repeat(40))).status).toBe(401);
    expect((await fetch(`${url}/v1/boxes/wake`, { headers: { authorization: `Bearer ${TOKEN}` } })).status).toBe(405);
    for (const operation of ["list", "constructor", "toString", ""]) expect((await post(url, operation, { userId: "user-a" })).status).toBe(404);
    expect(host.computers.size).toBe(0);
  });

  it("recusa um id vazio, com espaco, quebra de linha ou longo demais, e corpo que nao e JSON", async () => {
    const { url, host } = await start();

    for (const userId of ["", "a b", "a\nb", "a".repeat(129), 42]) expect((await post(url, "wake", { userId })).status).toBe(400);
    expect((await post(url, "wake", "nao e json")).status).toBe(400);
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
