import { describe, expect, it, vi } from "vitest";
import type { ChoiceCompletion, ChoiceRequest, NoAnswerReason } from "./choice";
import { ROUTER_LABEL_NAMES, ROUTER_SYSTEM_PROMPT, ROUTING_CONFIG } from "./config";
import { decideRoute, forcedDecision } from "./route";

const clock = () => 1_000;

/** O modelo de mentira da roteadora: responde o rotulo dado ou "sem resposta" com o motivo, pela porta do de verdade. */
function router(answer: string, reason?: NoAnswerReason) {
  const complete = vi.fn(async (_request: ChoiceRequest) =>
    reason ? { answer: null, reason } : { answer, model: "modelo/teste" },
  );
  return { complete, port: complete as unknown as ChoiceCompletion };
}

describe("decideRoute", () => {
  it("pergunta com o texto de sistema fixo, o pedido entre marcas, os rotulos como lista fechada e o prazo da roteadora", async () => {
    const { complete, port } = router("consulta");
    await decideRoute({ message: "o que tenho amanhã?" }, { complete: port, clock });
    const request = complete.mock.calls[0]?.[0];
    expect(request).toEqual({
      system: ROUTER_SYSTEM_PROMPT,
      user: "<pedido>\no que tenho amanhã?\n</pedido>",
      choices: ROUTER_LABEL_NAMES,
      timeoutMs: ROUTING_CONFIG.timeoutMs,
    });
  });

  it("repassa o modelo e a chave que quem chama escolheu (#434)", async () => {
    const { complete, port } = router("consulta");
    await decideRoute({ message: "x", model: "outro/modelo", apiKey: "outra-chave" }, { complete: port, clock });
    expect(complete.mock.calls[0]?.[0]).toMatchObject({ model: "outro/modelo", apiKey: "outra-chave" });
  });

  it.each([
    ["consulta", "query"],
    ["registro", "write"],
    ["config", "config"],
  ] as const)("%s escolhe o destino %s, sem papel", async (label, destination) => {
    const decision = await decideRoute({ message: "x" }, { complete: router(label).port, clock });
    expect(decision).toMatchObject({ destination, source: "router", label, confidence: 1, model: "modelo/teste" });
    expect(decision).not.toHaveProperty("role");
    expect(decision).not.toHaveProperty("tools");
  });

  it.each([
    ["conversa", "nenhuma", "organizador"],
    ["internet", "internet", "researcher"],
    ["codigo", "codigo", "coder"],
    ["internet+codigo", "ambos", "coder"],
  ] as const)("%s vai ao agente geral com as ferramentas %s (papel %s)", async (label, tools, role) => {
    const decision = await decideRoute({ message: "x" }, { complete: router(label).port, clock });
    expect(decision).toMatchObject({ destination: "agent", tools, role, roleSource: "router", source: "router" });
  });

  it("registro que manda criar um tipo de artefato, com os dados junto, vai ao agente geral", async () => {
    const message = "cria um modelo para minhas leituras. hoje: Duna, ficção, 40 páginas";
    const decision = await decideRoute({ message }, { complete: router("registro").port, clock });
    expect(decision).toMatchObject({ destination: "agent", tools: "nenhuma", role: "organizador", label: "registro", reason: "artifact_type_request" });
  });

  it("o rotulo SENSIVEL vira SensitiveDataError, sem destino", async () => {
    await expect(decideRoute({ message: "a senha é Tigre#2024" }, { complete: router("SENSIVEL").port, clock })).rejects.toMatchObject({
      name: "SensitiveDataError",
      message: "sensitive_data: the request carries a sensitive value",
    });
  });

  it.each(["no_key", "no_provider", "unavailable", "timeout", "out_of_list", "cancelled"] as const)(
    "sem resposta (%s) vai ao agente geral como researcher, com o motivo",
    async (reason) => {
      const decision = await decideRoute({ message: "x" }, { complete: router("", reason).port, clock });
      expect(decision).toEqual({
        destination: "agent",
        confidence: 0,
        answers: {},
        latencyMs: 0,
        model: null,
        source: "fallback",
        reason: `router_${reason}`,
        role: "researcher",
        roleSource: "fallback",
      });
    },
  );

  it("uma resposta que nao e rotulo tambem vai ao researcher", async () => {
    const decision = await decideRoute({ message: "x" }, { complete: router("talvez").port, clock });
    expect(decision).toMatchObject({ destination: "agent", source: "fallback", reason: "router_out_of_list", role: "researcher" });
  });

  it("cancelada por quem pediu, lanca o motivo do cancelamento em vez de decidir", async () => {
    const controller = new AbortController();
    controller.abort(new Error("cancelado pela pessoa"));
    const call = decideRoute({ message: "x" }, { complete: router("", "cancelled").port, clock, signal: controller.signal });
    await expect(call).rejects.toThrow("cancelado pela pessoa");
  });

  it("mede a latencia pelo relogio", async () => {
    let now = 0;
    const port = (async () => {
      now += 2_500;
      return { answer: "consulta", model: "m" };
    }) as unknown as ChoiceCompletion;
    expect((await decideRoute({ message: "x" }, { complete: port, clock: () => now })).latencyMs).toBe(2_500);
  });
});

describe("forcedDecision", () => {
  it("o prefixo fallback: vai ao agente geral com o papel da duvida", () => {
    expect(forcedDecision()).toEqual({ destination: "agent", confidence: 1, answers: {}, latencyMs: 0, model: null, source: "forced", role: "researcher", roleSource: "forced" });
  });
});
