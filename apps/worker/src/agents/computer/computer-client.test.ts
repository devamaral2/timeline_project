import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createComputerClient } from "./computer-client";

const folder = mkdtempSync(join(tmpdir(), "computer-client-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

function fakeAuth(...responses: Response[]) {
  const requests: { url: string; authorization: string | null; body: unknown }[] = [];
  const request = (async (url: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    requests.push({ url: String(url), authorization: headers.get("authorization"), body: JSON.parse(String(init?.body)) });
    return responses.shift() ?? new Response(null, { status: 204 });
  }) as typeof fetch;
  return { request, requests };
}

describe("o pedido do computador na porta interna do auth", () => {
  it("leva a credencial do worker, lida do arquivo, e devolve o estado e o endereco", async () => {
    const credentialFile = join(folder, "credencial");
    writeFileSync(credentialFile, "credencial-do-worker\n");
    const auth = fakeAuth(Response.json({ state: "running", address: "http://box:3800" }), new Response(null, { status: 204 }));
    const client = createComputerClient({ url: "http://auth-internal:3700/", credentialFile, fetch: auth.request });

    expect(await client.use("user-a", "run-1", { retry: true })).toEqual({ state: "running", address: "http://box:3800" });
    await client.release("user-a", "run-1");

    expect(auth.requests).toEqual([
      { url: "http://auth-internal:3700/internal/computers/uses", authorization: "Bearer credencial-do-worker", body: { userId: "user-a", useId: "run-1", retry: true } },
      { url: "http://auth-internal:3700/internal/computers/uses/release", authorization: "Bearer credencial-do-worker", body: { userId: "user-a", useId: "run-1" } },
    ]);
  });

  it("uma recusa do auth e um erro, sem repetir o que ele disse", async () => {
    const auth = fakeAuth(new Response("detalhe interno", { status: 401 }));
    const client = createComputerClient({ url: "http://auth-internal:3700", fetch: auth.request });

    await expect(client.use("user-a", "run-1")).rejects.toThrow("O auth respondeu 401 ao pedido do computador.");
  });
});
