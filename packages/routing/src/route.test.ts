import { describe, expect, it, vi } from "vitest";
import type { BonsaiCompletion, BonsaiRequest } from "./bonsai";
import { ROUTER_LABEL_NAMES, ROUTER_SYSTEM_PROMPT } from "./config";
import { RoutingUnavailableError } from "./ports";
import { decideRoute, forcedDecision } from "./route";
import { SensitiveDataError } from "./sensitive";

const clock = () => 1_000;

/** O Bonsai de mentira: devolve o rotulo dado ou lanca o erro dado. */
function bonsai(answer: string | Error) {
  const complete = vi.fn(async (_request: BonsaiRequest) => {
    if (answer instanceof Error) throw answer;
    return { text: answer, model: "bonsai/teste" };
  });
  return { complete, port: complete as BonsaiCompletion };
}

describe("decideRoute (Bonsai)", () => {
  it("pergunta ao Bonsai com o texto de sistema fixo, o pedido entre marcas e os rotulos como opcoes", async () => {
    const { complete, port } = bonsai("consulta");
    await decideRoute({ message: "o que tenho amanhã?" }, { complete: port, clock });
    const request = complete.mock.calls[0]?.[0];
    expect(request?.system).toBe(ROUTER_SYSTEM_PROMPT);
    expect(request?.user).toBe("<pedido>\no que tenho amanhã?\n</pedido>");
    expect(request?.choices).toEqual(ROUTER_LABEL_NAMES);
  });

  it.each([
    ["consulta", "query"],
    ["registro", "write"],
    ["config", "config"],
  ] as const)("%s escolhe o destino %s, sem papel", async (label, destination) => {
    const decision = await decideRoute({ message: "x" }, { complete: bonsai(label).port, clock });
    expect(decision).toMatchObject({ destination, source: "bonsai", label, confidence: 1, model: "bonsai/teste" });
    expect(decision).not.toHaveProperty("role");
    expect(decision).not.toHaveProperty("tools");
  });

  it.each([
    ["conversa", "nenhuma", "organizador"],
    ["internet", "internet", "researcher"],
    ["codigo", "codigo", "coder"],
    ["internet+codigo", "ambos", "coder"],
  ] as const)("%s vai ao agente geral com as ferramentas %s (papel %s)", async (label, tools, role) => {
    const decision = await decideRoute({ message: "x" }, { complete: bonsai(label).port, clock });
    expect(decision).toMatchObject({ destination: "agent", tools, role, roleSource: "bonsai", source: "bonsai" });
  });

  it("o rotulo SENSIVEL vira SensitiveDataError, sem destino", async () => {
    await expect(decideRoute({ message: "a senha é Tigre#2024" }, { complete: bonsai("SENSIVEL").port, clock })).rejects.toMatchObject({
      name: "SensitiveDataError",
      detector: "bonsai",
      message: expect.stringMatching(/^sensitive_data:/),
    });
  });

  it("o filtro de padroes barra antes de chamar o Bonsai", async () => {
    const { complete, port } = bonsai("registro");
    const error = await decideRoute({ message: "paga com o cartão 4111 1111 1111 1111" }, { complete: port, clock }).catch((caught) => caught);
    expect(error).toBeInstanceOf(SensitiveDataError);
    expect(error).toMatchObject({ detector: "pattern", kind: "card" });
    expect(complete).not.toHaveBeenCalled();
  });

  it.each([
    [new RoutingUnavailableError("no_url"), "bonsai_no_url"],
    [new RoutingUnavailableError("provider"), "bonsai_provider"],
    [new Error("boom"), "bonsai_error"],
  ])("Bonsai fora do ar vai ao agente geral como researcher (%s)", async (error, reason) => {
    const decision = await decideRoute({ message: "x" }, { complete: bonsai(error).port, clock });
    expect(decision).toEqual({
      destination: "agent",
      confidence: 0,
      answers: {},
      latencyMs: 0,
      model: null,
      source: "fallback",
      reason,
      role: "researcher",
      roleSource: "fallback",
    });
  });

  it("um rotulo que nao existe tambem vai ao researcher, com o modelo", async () => {
    const decision = await decideRoute({ message: "x" }, { complete: bonsai("talvez").port, clock });
    expect(decision).toMatchObject({ destination: "agent", source: "fallback", reason: "bonsai_label", model: "bonsai/teste", role: "researcher" });
  });

  it("cancelada, a chamada propaga o erro", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(decideRoute({ message: "x" }, { complete: bonsai(new Error("aborted")).port, clock, signal: controller.signal })).rejects.toThrow("aborted");
  });

  it("mede a latencia pelo relogio", async () => {
    let now = 0;
    const port: BonsaiCompletion = async () => {
      now += 2_500;
      return { text: "consulta", model: "m" };
    };
    expect((await decideRoute({ message: "x" }, { complete: port, clock: () => now })).latencyMs).toBe(2_500);
  });
});

describe("forcedDecision", () => {
  it("o prefixo fallback: vai ao agente geral com o papel da duvida", () => {
    expect(forcedDecision()).toEqual({ destination: "agent", confidence: 1, answers: {}, latencyMs: 0, model: null, source: "forced", role: "researcher", roleSource: "forced" });
  });
});
