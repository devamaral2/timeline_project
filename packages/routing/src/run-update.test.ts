import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { describe, expect, it, vi } from "vitest";
import { RoutingUnavailableError, type StructuredCompletion } from "./ports";
import { decideRoute, forcedDecision } from "./route";
import { toRunUpdate } from "./run-update";

const clock = () => 1_000;
const complete = (answers: Record<string, { choice: "yes" | "no"; probability: number }>) =>
  vi.fn(async () => ({ value: { answers }, model: "openrouter/jev" })) as unknown as StructuredCompletion;
const no = { choice: "no" as const, probability: 0.97 };
const yes = { choice: "yes" as const, probability: 0.97 };

describe("toRunUpdate", () => {
  it("monta a atualizacao routing.decision que o contrato aceita, sem gravar nada", async () => {
    const decision = await decideRoute({ message: "x" }, { complete: complete({ query: yes, write: no, config: no }), clock });
    const update = toRunUpdate(decision);
    expect(update.type).toBe("routing.decision");
    expect(parseAgentRunUpdateData(update.type, update.payload)).toEqual({ success: true, data: update.payload });
    expect(update.payload).toMatchObject({ destination: "query", source: "jev", model: "openrouter/jev" });
    expect(update.payload.answers.query).toEqual({ choice: "yes", probability: 0.97, confidence: 0.94 });
    expect(Object.keys(update.payload.answers)).toEqual(["query", "write", "config"]);
  });

  it("o fallback por falha leva o motivo, sem modelo e sem respostas", async () => {
    const down = (async () => {
      throw new RoutingUnavailableError("provider");
    }) as StructuredCompletion;
    const update = toRunUpdate(await decideRoute({ message: "x" }, { complete: down, clock }));
    expect(parseAgentRunUpdateData(update.type, update.payload)?.success).toBe(true);
    expect(update.payload).toEqual({
      destination: "agent", confidence: 0, answers: {}, latencyMs: 0, model: null, source: "fallback", reason: "jev_provider",
    });
  });

  it("o fallback por duvida leva as respostas e o motivo", async () => {
    const update = toRunUpdate(
      await decideRoute({ message: "x" }, { complete: complete({ query: yes, write: yes, config: no }), clock }),
    );
    expect(parseAgentRunUpdateData(update.type, update.payload)?.success).toBe(true);
    expect(update.payload).toMatchObject({ destination: "agent", source: "fallback", reason: "uncertain" });
    expect(Object.keys(update.payload.answers)).toHaveLength(3);
  });

  it("a latencia sai inteira mesmo com um relogio fracionario", async () => {
    let at = 0;
    const fractional = () => (at += 12.6);
    const update = toRunUpdate(await decideRoute({ message: "x" }, { complete: complete({ query: no, write: no, config: no }), clock: fractional }));
    expect(Number.isInteger(update.payload.latencyMs)).toBe(true);
    expect(parseAgentRunUpdateData(update.type, update.payload)?.success).toBe(true);
  });

  it("o destino escolhido pelo usuario (fallback:) tem a forma do contrato, sem consultar ninguem", () => {
    const update = toRunUpdate(forcedDecision());
    expect(update.payload).toEqual({ destination: "agent", confidence: 1, answers: {}, latencyMs: 0, model: null, source: "forced" });
    expect(parseAgentRunUpdateData(update.type, update.payload)?.success).toBe(true);
  });
});
