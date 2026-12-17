import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { describe, expect, it, vi } from "vitest";
import { RoutingUnavailableError, type StructuredCompletion } from "./ports";
import { decideRoute, forcedDecision } from "./route";
import { toRunUpdate } from "./run-update";

const clock = () => 1_000;
const no = { choice: "no" as const, probability: 0.97 };
const yes = { choice: "yes" as const, probability: 0.97 };
/** As cinco respostas de uma chamada so; `web` e `code` ficam `no` quando o teste nao as diz. */
const complete = (answers: Record<string, { choice: "yes" | "no"; probability: number }>) =>
  vi.fn(async () => ({ value: { answers: { web: no, code: no, ...answers } }, model: "openrouter/jev" })) as unknown as StructuredCompletion;

describe("toRunUpdate", () => {
  it("monta a atualizacao routing.decision que o contrato aceita, sem gravar nada", async () => {
    const decision = await decideRoute({ message: "x" }, { complete: complete({ query: yes, write: no, config: no }), clock, withRole: true });
    const update = toRunUpdate(decision);
    expect(update.type).toBe("routing.decision");
    expect(parseAgentRunUpdateData(update.type, update.payload)).toEqual({ success: true, data: update.payload });
    expect(update.payload).toMatchObject({ destination: "query", source: "jev", model: "openrouter/jev" });
    expect(update.payload.answers.query).toEqual({ choice: "yes", probability: 0.97, confidence: 0.94 });
    expect(Object.keys(update.payload.answers)).toEqual(["query", "write", "config", "web", "code"]);
    // O papel e do destino `agent`: os outros destinos nao o levam.
    expect(update.payload).not.toHaveProperty("role");
    expect(update.payload).not.toHaveProperty("roleSource");
  });

  it("o destino agent leva o papel e quem o escolheu, no formato do contrato", async () => {
    const update = toRunUpdate(await decideRoute({ message: "x" }, { complete: complete({ query: no, write: no, config: no, web: yes }), clock, withRole: true }));
    expect(parseAgentRunUpdateData(update.type, update.payload)).toEqual({ success: true, data: update.payload });
    expect(update.payload).toMatchObject({ destination: "agent", source: "jev", role: "researcher", roleSource: "jev" });
  });

  it("o fallback por falha leva o motivo, sem modelo e sem respostas", async () => {
    const down = (async () => {
      throw new RoutingUnavailableError("provider");
    }) as StructuredCompletion;
    const update = toRunUpdate(await decideRoute({ message: "x" }, { complete: down, clock, withRole: true }));
    expect(parseAgentRunUpdateData(update.type, update.payload)?.success).toBe(true);
    expect(update.payload).toEqual({
      destination: "agent", confidence: 0, answers: {}, latencyMs: 0, model: null, source: "fallback", reason: "jev_provider", role: "researcher", roleSource: "fallback",
    });
  });

  it("o fallback por duvida leva as respostas e o motivo", async () => {
    const update = toRunUpdate(
      await decideRoute({ message: "x" }, { complete: complete({ query: yes, write: yes, config: no }), clock, withRole: true }),
    );
    expect(parseAgentRunUpdateData(update.type, update.payload)?.success).toBe(true);
    expect(update.payload).toMatchObject({ destination: "agent", source: "fallback", reason: "uncertain" });
    expect(Object.keys(update.payload.answers)).toHaveLength(5);
  });

  it("a latencia sai inteira mesmo com um relogio fracionario", async () => {
    let at = 0;
    const fractional = () => (at += 12.6);
    const update = toRunUpdate(await decideRoute({ message: "x" }, { complete: complete({ query: no, write: no, config: no }), clock: fractional }));
    expect(Number.isInteger(update.payload.latencyMs)).toBe(true);
    expect(parseAgentRunUpdateData(update.type, update.payload)?.success).toBe(true);
  });

  it("o destino escolhido pelo usuario (fallback:) tem a forma do contrato, sem consultar ninguem", () => {
    const update = toRunUpdate(forcedDecision("agent", { withRole: true }));
    expect(update.payload).toEqual({ destination: "agent", confidence: 1, answers: {}, latencyMs: 0, model: null, source: "forced", role: "researcher", roleSource: "forced" });
    expect(parseAgentRunUpdateData(update.type, update.payload)?.success).toBe(true);
  });
});
