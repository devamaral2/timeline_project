import type { ArtifactDto } from "@repo/contracts";
import { describe, expect, test } from "vitest";
import { artifactRowFacts, artifactRowLayout, MISSING_AGENT_FILE_LINE } from "./artifact-row";

/** 14 de setembro de 2026, 12:00 em São Paulo. */
const NOW = new Date("2026-09-14T15:00:00.000Z");

function artifact(type: string, data: unknown, extra: Partial<ArtifactDto> = {}): ArtifactDto {
  return {
    id: `art-${type}`,
    name: type,
    type,
    data,
    schemaVersion: 1,
    global: false,
    derived: false,
    tags: ["casa"],
    revision: 1,
    createdAt: "2026-09-10T12:00:00.000Z",
    updatedAt: "2026-09-14T12:12:00.000Z",
    ...extra,
  } as ArtifactDto;
}

const totals = (kcal: number) => ({ totalCaloriesKcal: kcal, totalProteinGrams: 0, totalCarbohydrateGrams: 0, totalFatGrams: 0, totalFiberGrams: 0 });
const food = (kcal: number, generation?: "pending" | "completed" | "failed") =>
  artifact("food", { description: "Prato", items: [], totals: totals(kcal), ...(generation ? { generation: { status: generation } } : {}) });

describe("linha", () => {
  test("texto livre: quando mudou e as tags", () => {
    expect(artifactRowFacts(artifact("news", { body: "" }), NOW)).toEqual({ support: [{ text: "Hoje, 09:12" }], tags: ["casa"], figure: null, agentStatus: null });
  });

  test("refeição: calorias na ponta; calculando ou com falha, o status do agente", () => {
    expect(artifactRowFacts(food(1240.4, "completed"), NOW)).toMatchObject({ figure: "1.240 kcal", agentStatus: null });
    expect(artifactRowFacts(food(0), NOW)).toMatchObject({ figure: null, agentStatus: null });
    expect(artifactRowFacts(food(0, "pending"), NOW)).toMatchObject({ figure: null, agentStatus: "running" });
    expect(artifactRowFacts(food(0, "failed"), NOW)).toMatchObject({ figure: null, agentStatus: "failed" });
  });

  test("sono: duração e pontuação no lugar da data", () => {
    expect(artifactRowFacts(artifact("sleep", { trackedSleepTime: 460, score: 82 }), NOW).support).toEqual([{ text: "7 h 40", style: "mono" }, { text: "Pontuação 82" }]);
    expect(artifactRowFacts(artifact("sleep", { trackedSleepTime: 0, score: 0 }), NOW).support).toEqual([{ text: "Pontuação 0" }]);
  });

  test("sono: o profundo entra depois da pontuação, só quando informado e maior que zero", () => {
    const support = (data: Record<string, unknown>) => artifactRowFacts(artifact("sleep", { trackedSleepTime: 195, score: 41, ...data }), NOW).support;
    expect(support({ deepMinutes: 48 })).toEqual([{ text: "3 h 15", style: "mono" }, { text: "Pontuação 41" }, { text: "48 min profundo" }]);
    expect(support({ deepMinutes: 108 }).at(-1)).toEqual({ text: "1 h 48 profundo" });
    expect(support({ deepMinutes: 0 })).toEqual([{ text: "3 h 15", style: "mono" }, { text: "Pontuação 41" }]);
    expect(support({})).toEqual([{ text: "3 h 15", style: "mono" }, { text: "Pontuação 41" }]);
  });

  test("sono: a duração vai para a ponta direita e a segunda linha leva a pontuação e o profundo", () => {
    const facts = artifactRowFacts(artifact("sleep", { trackedSleepTime: 195, score: 41, deepMinutes: 48 }), NOW);
    expect(artifactRowLayout(facts)).toMatchObject({ rightMeta: "3 h 15", secondLine: "Pontuação 41 · 48 min profundo" });
  });

  test("treino: nomes dos exercícios sem repetir e a duração somada na ponta", () => {
    const workout = (workoutName: string, duration: number) => ({ id: workoutName, workoutCode: "free", workoutName, calories: 0, duration });
    const facts = artifactRowFacts(artifact("training", { caloriesBurned: 0, workouts: [workout("Corrida", 30), workout("Livre", 15), workout("Corrida", 15)] }), NOW);
    expect(facts).toMatchObject({ support: [{ text: "Hoje, 09:12" }, { text: "Corrida, Livre", style: "fill" }], figure: "1 h" });
  });

  test("exercício: só o código da categoria", () => {
    expect(artifactRowFacts(artifact("workout", { code: "running", category: "cardio", active: true }), NOW)).toEqual({
      support: [{ text: "cardio", style: "mono" }], tags: [], figure: null, agentStatus: null,
    });
  });

  test("skill e agente: a descrição do arquivo, o aviso de arquivo sumido ou, sem os dois, quando mudou", () => {
    const file = (extra: Record<string, unknown>) => artifact("skill", { path: "s/SKILL.md", hash: "x", missing: false, ...extra });
    expect(artifactRowFacts(file({ description: " Revisa. " }), NOW)).toMatchObject({ support: [{ text: "Revisa.", style: "fill" }], tags: [] });
    expect(artifactRowFacts(file({ description: "Revisa.", missing: true }), NOW).support).toEqual([{ text: MISSING_AGENT_FILE_LINE, style: "alert" }]);
    expect(artifactRowFacts(file({}), NOW).support).toEqual([{ text: "Hoje, 09:12" }]);
  });
});

describe("arrumação da linha", () => {
  test("o número do tipo vai para a direita e todo o apoio desce para a segunda linha", () => {
    const layout = artifactRowLayout({
      support: [{ text: "Hoje, 09:00" }, { text: "Corrida", style: "fill" }],
      tags: ["a", "b", "c", "d"],
      figure: "45 min",
      agentStatus: null,
    });
    expect(layout).toEqual({ rightMeta: "45 min", figure: true, secondLine: "Hoje, 09:00 · Corrida", tags: ["a", "b", "c"], hiddenTags: 1, agentStatus: null });
  });

  test("sem número, o primeiro trecho do apoio vai para a direita e a segunda linha fica com o resto", () => {
    const layout = artifactRowLayout({ support: [{ text: "Ontem, 21:12" }], tags: [], figure: null, agentStatus: "running" });
    expect(layout).toEqual({ rightMeta: "Ontem, 21:12", figure: false, secondLine: "", tags: [], hiddenTags: 0, agentStatus: "running" });
  });
});
