import { describe, expect, it } from "vitest";
import { personAgentName, personAgentNameKey } from "./person-agent-name";

describe("o nome de um agente", () => {
  it("fica guardado sem espacos sobrando e com os acentos compostos", () => {
    expect(personAgentName("  Vida \n  e sau\u0301de ")).toBe("Vida e sa\u00fade");
  });

  it("e o mesmo sem contar caixa, acento, espacos das pontas e o que nao se ve", () => {
    expect(personAgentNameKey("  FinanÇas\u200b ")).toBe("financas");
    expect(personAgentNameKey("\u200b \u0000")).toBe("");
  });
});
