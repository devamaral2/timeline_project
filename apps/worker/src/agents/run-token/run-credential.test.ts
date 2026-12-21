import { RunFailedError } from "@repo/agents";
import { describe, expect, it, vi } from "vitest";
import { fetchWithRunCredential, openRunCredential } from "./run-credential";
import { RUN_USER_INACTIVE_MESSAGE } from "./run-token-issuer";
import { createRunTokenIssuer } from "./run-token-issuer";

const request = { userId: "pessoa-1", runId: "run-1", projectId: null, role: "researcher", destination: "app-mcp" } as const;

/** Um auth de mentira que emite um token novo por pedido, ate a pessoa ser suspensa; e o relogio que o teste move. */
function setup() {
  const state = { now: 0, issued: 0, suspended: false };
  const issuer = createRunTokenIssuer({
    url: "http://auth.interno",
    now: () => state.now,
    fetch: (async () =>
      state.suspended
        ? Response.json({ code: "user_inactive" }, { status: 403 })
        : Response.json({ token: `token-${++state.issued}`, expiresIn: 600 })) as typeof fetch,
  });
  return { state, credential: openRunCredential(issuer, request) };
}

/** O destino: responde o que o teste enfileirar e, depois, 200; guarda a credencial de cada pedido. */
function destination(...answers: (number | "network-error")[]) {
  const seen: (string | null)[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    seen.push(new Headers(init.headers).get("authorization"));
    const answer = answers.shift() ?? 200;
    if (answer === "network-error") throw new TypeError("fetch failed");
    return new Response("ok", { status: answer });
  }) as typeof fetch;
  return { seen, fetchImpl };
}

const post = (fetchImpl: typeof fetch) => fetchImpl("http://destino/mcp", { method: "POST", body: "{}" });
const fast = { retryMs: 1, windowMs: 200 };

describe("a credencial de uma execucao", () => {
  it("cada pedido leva o token que vale naquela hora", async () => {
    const { state, credential } = setup();
    const { seen, fetchImpl } = destination();
    const call = fetchWithRunCredential(credential, { fetch: fetchImpl });

    await post(call);
    state.now += 3 * 600_000;
    await post(call);

    expect(seen).toEqual(["Bearer token-1", "Bearer token-2"]);
    credential.close();
  });

  it.each([["network-error"], [502], [503]] as const)("repete o pedido numa falha passageira (%s), sem derrubar a execucao", async (failure) => {
    const { credential } = setup();
    const { seen, fetchImpl } = destination(failure, failure);

    const response = await post(fetchWithRunCredential(credential, { fetch: fetchImpl, ...fast }));

    expect(response.status).toBe(200);
    expect(seen).toHaveLength(3);
    expect(credential.refused.aborted).toBe(false);
    credential.close();
  });

  it("passada a janela, a falha passageira volta a quem chamou", async () => {
    const { credential } = setup();
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;

    await expect(post(fetchWithRunCredential(credential, { fetch: down, retryMs: 5, windowMs: 20 }))).rejects.toThrow("fetch failed");
    expect(credential.refused.aborted).toBe(false);
    credential.close();
  });

  it("um 401 pede outro token ao auth e repete uma vez so", async () => {
    const { credential } = setup();
    const { seen, fetchImpl } = destination(401, 401);

    const response = await post(fetchWithRunCredential(credential, { fetch: fetchImpl, ...fast }));

    expect(response.status).toBe(401);
    expect(seen).toEqual(["Bearer token-1", "Bearer token-2"]);
    expect(credential.refused.aborted).toBe(false);
    credential.close();
  });

  it("um 401 de pessoa suspensa encerra a execucao com o motivo, sem nova tentativa", async () => {
    const { state, credential } = setup();
    await credential.token();
    state.suspended = true;
    const { seen, fetchImpl } = destination(401);

    await expect(post(fetchWithRunCredential(credential, { fetch: fetchImpl, ...fast }))).rejects.toThrow(RUN_USER_INACTIVE_MESSAGE);

    expect(seen).toHaveLength(1);
    expect(credential.refused.reason).toBeInstanceOf(RunFailedError);
    expect(credential.refused.reason).toMatchObject({ message: RUN_USER_INACTIVE_MESSAGE, retryable: false });
    credential.close();
  });

  it("a pessoa ja suspensa ao comecar: o primeiro token ja diz o motivo", async () => {
    const { state, credential } = setup();
    state.suspended = true;
    // O pedido da abertura saiu antes da suspensao: quem descobre e o pedido seguinte.
    state.now += 3 * 600_000;

    await expect(credential.token()).rejects.toMatchObject({ message: RUN_USER_INACTIVE_MESSAGE, retryable: false });
    expect(credential.refused.aborted).toBe(true);
    credential.close();
  });
});
