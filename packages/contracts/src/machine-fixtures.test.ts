import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { machineReportResultSchema, machineReportSchema } from "./schemas";

/**
 * Os JSON de `packages/contracts/fixtures` são o exemplo do contrato do app do computador (ADR 0090, #532): quem faz a parte do
 * app os lê nos testes dele. Aqui eles são conferidos contra os schemas que a API usa, para o exemplo nunca divergir do contrato.
 */
const read = (name: string): unknown => JSON.parse(readFileSync(join(__dirname, "..", "fixtures", name), "utf8"));

describe("fixtures do contrato do app do computador", () => {
  it("o relato de exemplo é um corpo que a API aceita", () => {
    const report = machineReportSchema.parse(read("machine-report.json"));
    expect(report.models.map((model) => model.state)).toEqual(["ready", "downloading", "available", "available"]);
    expect(report.handledRequestId).toBe(6);
  });

  it("a resposta de exemplo é a que a API devolve, com os pedidos pendentes e os mesmos pedidos nos modelos", () => {
    const result = machineReportResultSchema.parse(read("machine-report-result.json"));
    expect(result.requests).toEqual([
      { id: 7, modelId: "qwen-3-4b", action: "download" },
      { id: 8, modelId: "gemma-4-e4b", action: "stop" },
    ]);
    for (const pending of result.requests) {
      const model = result.machine.models.find((entry) => entry.id === pending.modelId);
      expect(model?.request).toMatchObject({ id: pending.id, action: pending.action });
    }
    expect(result.machine.models.map((model) => model.id)).toEqual(
      (read("machine-report.json") as { models: { id: string }[] }).models.map((model) => model.id),
    );
  });
});
