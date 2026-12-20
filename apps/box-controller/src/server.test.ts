import { afterEach, describe, expect, it } from "vitest";
import { createBoxControllerServer } from "./server";

const TOKEN = "t".repeat(40);
const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const service of open.splice(0)) await service.close();
});

async function start(ensure = async (userId: string, state: "running" | "paused") => ({ boxId: `box-of-${userId}`, url: `http://box-of-${userId}`, state })) {
  const asked: string[] = [];
  const service = createBoxControllerServer({
    token: TOKEN,
    ensure: async (userId, state) => {
      asked.push(`${userId}:${state}`);
      return ensure(userId, state);
    },
  });
  open.push(service);
  return { url: `http://127.0.0.1:${await service.listen()}`, asked };
}

// `null` manda sem cabecalho (um `undefined` cairia no padrao e mandaria o token certo).
const post = (url: string, body: unknown, token: string | null = TOKEN) =>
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
    expect(await response.json()).toEqual({ ok: true, boxId: "box-of-user-a", url: "http://box-of-user-a", state: "running" });
    expect(asked).toEqual(["user-a:running"]);
  });

  it("pausa e volta o box pelo estado pedido; outro estado e 400", async () => {
    const { url, asked } = await start();

    expect((await post(url, { userId: "user-a", state: "paused" })).status).toBe(200);
    expect((await post(url, { userId: "user-a", state: "running" })).status).toBe(200);
    expect((await post(url, { userId: "user-a", state: "deleted" })).status).toBe(400);
    expect(asked).toEqual(["user-a:paused", "user-a:running"]);
  });

  it("sem token, com outro token ou com GET: nada e criado", async () => {
    const { url, asked } = await start();

    expect((await post(url, { userId: "user-a" }, null)).status).toBe(401);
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
