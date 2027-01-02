import { describe, expect, it } from "vitest";
import { agentFileText, personAgentInstructions, personAgentName, personAgentNameKey } from "./person-agents";

describe("o nome de um agente", () => {
  it("fica guardado sem espacos sobrando e com os acentos compostos", () => {
    expect(personAgentName("  Vida \n  e sau\u0301de ")).toBe("Vida e sa\u00fade");
  });

  it("e o mesmo sem contar caixa, acento, espacos das pontas e o que nao se ve", () => {
    expect(personAgentNameKey("  FinanÇas\u200b ")).toBe("financas");
    expect(personAgentNameKey("\u200b \u0000")).toBe("");
  });
});

describe("o AGENTS.md que a ficha mostra", () => {
  it("e a base do acesso e, no fim, as mesmas instrucoes que o worker da ao agente", () => {
    expect(agentFileText("\n# Papel\n", { name: "  Vida  boa ", how: " Seja breve. \n" })).toBe(`# Papel\n\n${personAgentInstructions({ name: "Vida boa", how: "Seja breve." })}`);
  });

  it("sem nome ainda, e so a base", () => {
    expect(agentFileText("# Papel\n", { name: " \u200b", how: "Seja breve." })).toBe("# Papel");
  });
});
