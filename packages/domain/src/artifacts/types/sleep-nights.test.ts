import { describe, expect, test } from "vitest";
import { Artifact } from "../entities/artifact.entity";
import { sleepNightsOf } from "./sleep-nights";

const at = (day: number) => new Date(Date.UTC(2026, 11, day));
const artifact = (id: string, data: object, over: { userId?: string; type?: string; createdAt?: Date } = {}) =>
  Artifact.rehydrate({
    id, userId: over.userId ?? "u1", name: id, type: over.type ?? "sleep", schemaVersion: 1,
    data: over.type && over.type !== "sleep" ? { body: "x" } : { trackedSleepTime: 400, score: 70, ...data },
    revision: 1, createdAt: over.createdAt ?? at(1), updatedAt: at(1),
  });

describe("sleepNightsOf", () => {
  test("ordena as noites do dono pela data, da mais antiga para a mais recente", () => {
    const nights = sleepNightsOf([
      artifact("c", { date: "2026-12-03" }), artifact("a", { date: "2026-12-01" }), artifact("b", { date: "2026-12-02" }),
    ], "u1");
    expect(nights.map((night) => [night.artifact.id, night.date])).toEqual([
      ["a", "2026-12-01"], ["b", "2026-12-02"], ["c", "2026-12-03"],
    ]);
  });

  test("a mesma data desempata pela criacao e depois pelo id", () => {
    const nights = sleepNightsOf([
      artifact("z", { date: "2026-12-01" }, { createdAt: at(2) }),
      artifact("b", { date: "2026-12-01" }, { createdAt: at(1) }),
      artifact("a", { date: "2026-12-01" }, { createdAt: at(1) }),
    ], "u1");
    expect(nights.map((night) => night.artifact.id)).toEqual(["a", "b", "z"]);
  });

  test("deixa de fora a noite sem data, a de outro dono e o que nao e sono", () => {
    const nights = sleepNightsOf([
      artifact("sem-data", {}),
      artifact("de-outro", { date: "2026-12-01" }, { userId: "u2" }),
      artifact("nota", {}, { type: "text" }),
      artifact("ok", { date: "2026-12-01" }),
    ], "u1");
    expect(nights.map((night) => night.artifact.id)).toEqual(["ok"]);
  });
});
