import { describe, expect, test } from "vitest";
import { ArtifactValidationError } from "../errors/artifact.errors";
import { Artifact } from "./artifact.entity";

const base = { userId: "user-1", data: { body: "oi" } };

describe("a proveniencia e a chave de idempotencia do artefato", () => {
  test("um artefato de pessoa nasce sem as duas", () => {
    const artifact = Artifact.create(base);

    expect(artifact.createdByRunId).toBeUndefined();
    expect(artifact.idempotencyKey).toBeUndefined();
  });

  test("a execucao que criou e a chave sobrevivem a uma revisao e a assinatura da IA", () => {
    const created = Artifact.create({ ...base, createdByRunId: "run-1", idempotencyKey: "run-1:call-1" });

    const revised = created.revise({ name: "Titulo novo" });
    const signed = created.writtenBy({ provider: "openai", model: "m" });

    expect(revised.createdByRunId).toBe("run-1");
    expect(revised.idempotencyKey).toBe("run-1:call-1");
    expect(signed.createdByRunId).toBe("run-1");
    expect(signed.idempotencyKey).toBe("run-1:call-1");
  });

  test("a copia de um alimento para uma tarefa e um artefato novo, sem a origem do original", () => {
    const food = Artifact.create({
      type: "food", name: "Arroz", userId: "user-1", createdByRunId: "run-1", idempotencyKey: "k",
      data: {
        description: "arroz", items: [],
        totals: { totalCaloriesKcal: 0, totalProteinGrams: 0, totalCarbohydrateGrams: 0, totalFatGrams: 0, totalFiberGrams: 0 },
      },
    });

    const copy = food.copyForTask("user-1");

    expect(copy.createdByRunId).toBeUndefined();
    expect(copy.idempotencyKey).toBeUndefined();
  });

  test("ao ler um artefato gravado os dois campos voltam como foram gravados", () => {
    const at = new Date("2026-08-31T12:00:00.000Z");
    const artifact = Artifact.rehydrate({
      ...base, id: "a1", name: "N", type: "text", schemaVersion: 1, revision: 1, createdAt: at, updatedAt: at,
      createdByRunId: "run-3", idempotencyKey: "k3",
    });

    expect(artifact.createdByRunId).toBe("run-3");
    expect(artifact.idempotencyKey).toBe("k3");
  });

  test("o artefato global nao tem chave de idempotencia: a unicidade e por usuario", () => {
    expect(() =>
      Artifact.create({ type: "food", data: { description: "x", items: [], totals: { totalCaloriesKcal: 0, totalProteinGrams: 0, totalCarbohydrateGrams: 0, totalFatGrams: 0, totalFiberGrams: 0 } }, idempotencyKey: "k" }),
    ).toThrow(ArtifactValidationError);
  });

  test.each([
    ["createdByRunId", ""],
    ["createdByRunId", "x".repeat(201)],
    ["idempotencyKey", ""],
    ["idempotencyKey", "x".repeat(201)],
  ] as const)("recusa %s com o valor %j", (field, value) => {
    expect(() => Artifact.create({ ...base, [field]: value })).toThrow(ArtifactValidationError);
  });
});
