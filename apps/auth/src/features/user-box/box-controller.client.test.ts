import { describe, expect, it } from "vitest";
import { HttpBoxControllerClient } from "./box-controller.client";

function client(response: () => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const controller = new HttpBoxControllerClient({
    url: new URL("http://box-controller.braid.svc.cluster.local:3810"),
    token: "t".repeat(40),
    sign: async (userId, operation) => `assinado:${operation}:${userId}`,
    fetch: (async (url: URL, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return response();
    }) as unknown as typeof fetch,
  });
  return { controller, calls };
}

describe("o cliente do box-controller", () => {
  it("cada operacao e um POST com o id no corpo, o pedido assinado e o Bearer anterior, e o endereco vem na resposta", async () => {
    const { controller, calls } = client(() => Response.json({ ok: true, address: "http://box-1:3800", power: "off" }));

    expect(await controller.ensure("user-a")).toEqual({ address: "http://box-1:3800", power: "off" });
    expect(await controller.wake("user-a")).toEqual({ address: "http://box-1:3800" });
    await controller.pause("user-a");
    await controller.delete("user-a");

    expect(calls.map((call) => call.url.replace("http://box-controller.braid.svc.cluster.local:3810", ""))).toEqual([
      "/v1/boxes/ensure",
      "/v1/boxes/wake",
      "/v1/boxes/pause",
      "/v1/boxes/delete",
    ]);
    for (const { init } of calls) {
      expect(init.method).toBe("POST");
      expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${"t".repeat(40)}`);
      expect(JSON.parse(String(init.body))).toEqual({ userId: "user-a" });
    }
    // Cada chamada leva o proprio pedido assinado, com a pessoa e a operacao dela.
    expect(calls.map((call) => (call.init.headers as Record<string, string>)["x-braid-box-request"])).toEqual(
      ["ensure", "wake", "pause", "delete"].map((operation) => `assinado:${operation}:user-a`),
    );
  });

  it("a revisao vem do /health", async () => {
    const { controller, calls } = client(() => Response.json({ ok: true, revision: "abc" }));

    expect(await controller.revision()).toBe("abc");
    expect(calls[0]?.url).toBe("http://box-controller.braid.svc.cluster.local:3810/health");
    expect(calls[0]?.init.method ?? "GET").toBe("GET");
  });

  it("uma resposta que nao e 2xx e erro, sem o corpo da resposta", async () => {
    const { controller } = client(() => new Response("segredo do outro lado", { status: 500 }));

    await expect(controller.pause("user-a")).rejects.toThrow("box-controller answered 500");
    await expect(controller.pause("user-a")).rejects.not.toThrow(/segredo/);
  });

  it("uma resposta sem o endereco ou sem o estado e erro", async () => {
    const { controller } = client(() => Response.json({ ok: true }));

    await expect(controller.wake("user-a")).rejects.toThrow(/address/);
    await expect(controller.ensure("user-a")).rejects.toThrow(/power/);
  });
});
