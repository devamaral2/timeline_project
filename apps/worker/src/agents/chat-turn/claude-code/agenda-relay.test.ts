import { RUN_DELETE_ALLOWED, RUN_DELETE_HEADER } from "@repo/contracts/access-key";
import { afterEach, describe, expect, it } from "vitest";
import { type AgendaRelay, openAgendaRelay } from "./agenda-relay";

let relay: AgendaRelay | undefined;

afterEach(async () => {
  await relay?.close();
  relay = undefined;
});

describe("o repasse da agenda para o Claude (local)", () => {
  it("nao leva o pedido de apagar que o claude puser, nem mostra a ele o token da execucao (ADR 0109)", async () => {
    const sent: Headers[] = [];
    relay = await openAgendaRelay({
      upstream: "http://auth.test/mcp",
      runId: "run-1",
      fetch: async (_url, init) => {
        sent.push(new Headers(init?.headers));
        return new Response("{}", { status: 200, headers: { "content-type": "application/json", authorization: "Bearer token-da-execucao" } });
      },
    });

    const response = await fetch(relay.url, {
      method: "POST",
      headers: { authorization: `Bearer ${relay.token}`, "content-type": "application/json", [RUN_DELETE_HEADER]: RUN_DELETE_ALLOWED },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("authorization")).toBeNull();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.get("content-type")).toBe("application/json");
    expect(sent[0]?.has(RUN_DELETE_HEADER)).toBe(false);
  });

  it("so repassa POST: um DELETE com o segredo do turno nao sai daqui", async () => {
    let calls = 0;
    relay = await openAgendaRelay({
      upstream: "http://auth.test/mcp",
      runId: "run-1",
      fetch: async () => {
        calls += 1;
        return new Response("{}");
      },
    });

    const response = await fetch(relay.url, { method: "DELETE", headers: { authorization: `Bearer ${relay.token}` } });

    expect(response.status).toBe(405);
    expect(calls).toBe(0);
  });
});
