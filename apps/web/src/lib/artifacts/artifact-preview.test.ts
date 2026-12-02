import type { ArtifactDto } from "@repo/contracts";
import { expect, test } from "vitest";
import { artifactPreviewOf } from "./artifact-preview";

function artifact(overrides: Record<string, unknown>): ArtifactDto {
  return { id: "a", name: "Artefato", schemaVersion: 1, global: false, derived: false, tags: [], revision: 1, createdAt: "", updatedAt: "", ...overrides } as unknown as ArtifactDto;
}

test("a refeição mostra os macros e a descrição", () => {
  const preview = artifactPreviewOf(artifact({
    type: "food",
    data: {
      description: "Arroz e feijão",
      items: [],
      totals: { totalCaloriesKcal: 420, totalProteinGrams: 18.4, totalCarbohydrateGrams: 52, totalFatGrams: 9.6, totalFiberGrams: 4 },
      generation: { status: "completed" },
    },
  }));

  expect(preview.excerpt).toBe("Arroz e feijão");
  expect(preview.macros?.map((macro) => `${macro.label} ${macro.value}`)).toEqual(["Prot 18,4 g", "Carb 52 g", "Gord 9,6 g"]);
});

test("o sono mostra duração e pontuação", () => {
  const preview = artifactPreviewOf(artifact({ type: "sleep", data: { trackedSleepTime: 444, score: 86 } }));

  expect(preview.facts).toEqual([
    { label: "Duração", value: "7 h 24" },
    { label: "Pontuação", value: "86" },
  ]);
});

test("o treino lista os exercícios com a duração", () => {
  const preview = artifactPreviewOf(artifact({
    type: "training",
    data: { workouts: [{ workoutName: "Agachamento", duration: 20 }, { workoutName: "Prancha", duration: 5 }], caloriesBurned: 300 },
  }));

  expect(preview.facts).toEqual([
    { label: "Agachamento", value: "20 min" },
    { label: "Prancha", value: "5 min" },  ]);
});

test("a nota mostra as primeiras linhas, sem marcação de markdown", () => {
  const preview = artifactPreviewOf(artifact({ type: "text", data: { body: "# Título\n\n**Negrito** e `código`." } }));

  expect(preview.excerpt).toBe("Título Negrito e código.");
});

test("o arquivo do Hermes ausente vira aviso em vermelho", () => {
  const preview = artifactPreviewOf(artifact({ type: "skill", data: { path: "skills/x.md", hash: "h", missing: true } }));

  expect(preview.alert).toBe("O arquivo não está mais na pasta.");
  expect(preview.excerpt).toBeUndefined();
});
