import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { machineFolderAnswerSchema, machineReportResultSchema, machineReportSchema } from "./schemas";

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

  it("as respostas de exemplo a um pedido de pasta (ADR 0102) são corpos que a API aceita", () => {
    const answers = read("machine-folder-answers.json") as Record<string, unknown>;
    expect(Object.values(answers).map((answer) => machineFolderAnswerSchema.parse(answer).result)).toEqual(["folders", "linked", "refused"]);
  });

  it("a resposta de exemplo é a que a API devolve, com os pedidos pendentes e os mesmos pedidos nos modelos", () => {
    const result = machineReportResultSchema.parse(read("machine-report-result.json"));
    expect(result.requests.map(({ id, modelId, action, model }) => [id, modelId, action, model?.source.kind ?? null])).toEqual([
      [7, "qwen-3-4b", "download", "huggingface"],
      [8, "gemma-4-e4b", "stop", null],
      [9, "ollama~qwen3~8b", "download", "ollama"],
      [10, "gemma-4-e2b", "delete", null],
    ]);
    for (const pending of result.requests) {
      const model = result.machine.models.find((entry) => entry.id === pending.modelId);
      expect(model?.request).toMatchObject({ id: pending.id, action: pending.action });
    }
    // Os que o computador relatou e, no fim, o que se pediu para baixar e ele ainda nao conhece.
    const told = (read("machine-report.json") as { models: { id: string }[] }).models.map((model) => model.id);
    expect(result.machine.models.map((model) => model.id)).toEqual([...told, "ollama~qwen3~8b"]);
  });
});
