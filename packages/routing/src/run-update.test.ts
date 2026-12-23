import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { describe, expect, it } from "vitest";
import type { ChoiceCompletion } from "./choice";
import { decideRoute, forcedDecision } from "./route";
import { toRunUpdate } from "./run-update";

const clock = () => 1_000;
const port = (answer: string) => (async () => ({ answer, model: "modelo/teste" })) as unknown as ChoiceCompletion;
const silent = (async () => ({ answer: null, reason: "timeout" })) as unknown as ChoiceCompletion;

describe("toRunUpdate", () => {
  it("um destino do banco: o contrato aceita, sem papel nem ferramentas", async () => {
    const update = toRunUpdate(await decideRoute({ message: "x" }, { complete: port("registro"), clock }));
    expect(parseAgentRunUpdateData(update.type, update.payload)).toEqual({ success: true, data: update.payload });
    expect(update.payload).toEqual({ destination: "write", confidence: 1, answers: {}, latencyMs: 0, model: "modelo/teste", source: "router", label: "registro" });
  });

  it("o destino agent leva o acesso, quem escolheu e o retrato do agente", async () => {
    const agent = { id: "01A", name: "Programador", icon: "code", role: "coder", how: "", model: null } as const;
    const update = toRunUpdate(await decideRoute({ message: "x", agents: [{ ...agent, when: "Código" }] }, { complete: port("agente_1"), clock }));
    expect(parseAgentRunUpdateData(update.type, update.payload)).toEqual({ success: true, data: update.payload });
    expect(update.payload).toMatchObject({ destination: "agent", role: "coder", roleSource: "router", label: "agente_1", agent });
  });

  it("o caminho de seguranca e o forcado tambem passam no contrato", async () => {
    for (const decision of [forcedDecision(), await decideRoute({ message: "x" }, { complete: silent, clock })]) {
      const update = toRunUpdate(decision);
      expect(parseAgentRunUpdateData(update.type, update.payload)).toEqual({ success: true, data: update.payload });
    }
  });
});
