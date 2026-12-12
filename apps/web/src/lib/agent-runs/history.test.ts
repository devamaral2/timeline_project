import type { AgentRunDto, TaskSituation } from "@repo/contracts";
import { expect, test } from "vitest";
import { filterRuns, groupByDrawer, historySummary, NO_FILTER } from "./history";

const run = (overrides: Partial<AgentRunDto> & { id: string }): AgentRunDto => ({
  kind: "general-agent", status: "succeeded", prompt: "pedido", projectId: null, result: null, error: null,
  createdAt: "2026-12-11T12:00:00.000Z", startedAt: null, finishedAt: null, phase: null, conversationId: null, meta: {}, ...overrides,
});

test("a busca olha o pedido e a falha; projeto e tipo estreitam; 'sem projeto' tambem filtra", () => {
  const runs = [
    run({ id: "1", prompt: "Treino da semana", projectId: "saude" }),
    run({ id: "2", prompt: "Deploy 2.4.1", kind: "deploy", status: "failed", error: "timeout no lock" }),
    run({ id: "3", prompt: "outra coisa", projectId: "saude", kind: "deploy" }),
  ];
  expect(filterRuns(runs, { ...NO_FILTER, query: "TREINO" }).map((r) => r.id)).toEqual(["1"]);
  expect(filterRuns(runs, { ...NO_FILTER, query: "lock" }).map((r) => r.id)).toEqual(["2"]);
  expect(filterRuns(runs, { ...NO_FILTER, projectId: "saude", kind: "deploy" }).map((r) => r.id)).toEqual(["3"]);
  expect(filterRuns(runs, { ...NO_FILTER, projectId: "none" }).map((r) => r.id)).toEqual(["2"]);
});

test("as gavetas seguem a situacao; sem situacao vai para Revisadas", () => {
  const runs = [run({ id: "a" }), run({ id: "b" }), run({ id: "c", kind: "save-content" })];
  const by: Record<string, TaskSituation | null> = { a: "to_review", b: "bookmarked", c: null };
  const groups = groupByDrawer(runs, (r) => by[r.id]);
  expect(groups.to_review.map((r) => r.id)).toEqual(["a"]);
  expect(groups.bookmarked.map((r) => r.id)).toEqual(["b"]);
  expect(groups.reviewed.map((r) => r.id)).toEqual(["c"]);
});

test("o resumo conta o filtro ou o que falta revisar", () => {
  expect(historySummary({ filtering: true, shown: 1, toReview: 3, later: 2 })).toBe("1 execução no filtro");
  expect(historySummary({ filtering: false, shown: 5, toReview: 3, later: 2 })).toBe("3 para revisão · 2 para depois");
  expect(historySummary({ filtering: false, shown: 5, toReview: 0, later: 0 })).toBe("Tudo revisado");
});
