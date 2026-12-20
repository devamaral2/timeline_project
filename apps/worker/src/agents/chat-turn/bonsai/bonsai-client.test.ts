import { RoutingUnavailableError } from "@repo/routing";
import { describe, expect, it, vi } from "vitest";
import { createBonsaiCompletion } from "./bonsai-client";

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

describe("createBonsaiCompletion", () => {
  it("manda o texto de sistema, o do usuario, as opcoes e o token ao servidor do Bonsai", async () => {
    const fetch = vi.fn(async () => ok({ text: "consulta", model: "bonsai/9b", ms: 2400 }));
    const complete = createBonsaiCompletion({ url: () => "http://bonsai.local:8089/", token: () => "t0k", fetch: fetch as never });

    expect(await complete({ system: "S", user: "U", choices: ["a", "b"], maxTokens: 4 })).toEqual({ text: "consulta", model: "bonsai/9b" });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://bonsai.local:8089/v1/complete");
    expect(init.headers).toMatchObject({ Authorization: "Bearer t0k" });
    expect(JSON.parse(String(init.body))).toEqual({ system: "S", user: "U", choices: ["a", "b"], max_tokens: 4 });
  });

  it("sem BONSAI_URL lanca no_url sem tocar a rede", async () => {
    const fetch = vi.fn();
    const error = await createBonsaiCompletion({ url: () => undefined, fetch: fetch as never })({ system: "S", user: "U" }).catch((caught) => caught);
    expect(error).toBeInstanceOf(RoutingUnavailableError);
    expect(error.reason).toBe("no_url");
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["HTTP 503", async () => new Response("x", { status: 503 })],
    ["resposta sem texto", async () => ok({ model: "m" })],
    ["rede fora", async () => Promise.reject(new TypeError("fetch failed"))],
  ])("%s vira provider", async (_name, fetch) => {
    const error = await createBonsaiCompletion({ url: () => "http://x", fetch: fetch as never })({ system: "S", user: "U" }).catch((caught) => caught);
    expect(error).toMatchObject({ name: "RoutingUnavailableError", reason: "provider" });
  });
});
