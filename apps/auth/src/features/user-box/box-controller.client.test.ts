import { describe, expect, it } from "vitest";
import { HttpBoxControllerClient } from "./box-controller.client";

describe("o cliente do box-controller", () => {
  it("pede o box com POST /v1/boxes, o id no corpo e o Bearer do controlador", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const client = new HttpBoxControllerClient({
      url: new URL("http://box-controller.braid.svc.cluster.local:3810"),
      token: "t".repeat(40),
      fetch: (async (url: URL, init: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as unknown as typeof fetch,
    });

    await client.requestBox("user-a", "running");

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://box-controller.braid.svc.cluster.local:3810/v1/boxes");
    expect(calls[0]?.init.method).toBe("POST");
    expect((calls[0]?.init.headers as Record<string, string>).authorization).toBe(`Bearer ${"t".repeat(40)}`);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ userId: "user-a", state: "running" });
  });

  it("uma resposta que nao e 2xx e erro, sem o corpo da resposta", async () => {
    const client = new HttpBoxControllerClient({
      url: new URL("http://controller"),
      token: "t".repeat(40),
      fetch: (async () => new Response("segredo do outro lado", { status: 500 })) as unknown as typeof fetch,
    });

    await expect(client.requestBox("user-a", "paused")).rejects.toThrow("box-controller answered 500");
    await expect(client.requestBox("user-a", "paused")).rejects.not.toThrow(/segredo/);
  });
});
