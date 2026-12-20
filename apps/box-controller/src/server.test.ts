import { afterEach, describe, expect, it } from "vitest";
import { createBoxControllerServer } from "./server";

const TOKEN = "t".repeat(40);
const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const service of open.splice(0)) await service.close();
});

async function start(ensure = async (userId: string) => ({ boxId: `box-of-${userId}`, url: `http://box-of-${userId}` })) {
  const asked: string[] = [];
  const service = createBoxControllerServer({
    token: TOKEN,
    ensure: async (userId) => {
      asked.push(userId);
      return ensure(userId);
    },
  });
  open.push(service);
  return { url: `http://127.0.0.1:${await service.listen()}`, asked };
}

const post = (url: string, body: unknown, token: string | undefined = TOKEN) =>
  fetch(`${url}/v1/boxes`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("o servidor do controlador", () => {
  it("com o token do auth garante o box do usuario e devolve o nome e o endereco", async () => {
    const { url, asked } = await start();

    const response = await post(url, { userId: "user-a" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, boxId: "box-of-user-a", url: "http://box-of-user-a" });
    expect(asked).toEqual(["user-a"]);
  });

  it("sem token, com outro token ou com GET: nada e criado", async () => {
    const { url, asked } = await start();

    expect((await post(url, { userId: "user-a" }, undefined)).status).toBe(401);
    expect((await post(url, { userId: "user-a" }, "x".repeat(40))).status).toBe(401);
    expect((await fetch(`${url}/v1/boxes`, { headers: { authorization: `Bearer ${TOKEN}` } })).status).toBe(405);
    expect(asked).toEqual([]);
  });

  it("recusa um id vazio, com espaco, quebra de linha ou longo demais, e corpo que nao e JSON", async () => {
    const { url, asked } = await start();

    for (const userId of ["", "a b", "a\nb", "a".repeat(129), 42]) expect((await post(url, { userId })).status).toBe(400);
    expect((await post(url, "nao e json")).status).toBe(400);
    expect(asked).toEqual([]);
  });

  it("uma falha do Kubernetes vira 502 sem detalhe, e o /health e aberto", async () => {
    const { url } = await start(async () => {
      throw new Error("Kubernetes answered 500");
    });

    const response = await post(url, { userId: "user-a" });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "provision_failed" });
    expect((await fetch(`${url}/health`)).status).toBe(200);
  });
});
