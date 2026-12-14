import type { AgentRunDto, TaskSituation } from "@repo/contracts";
import { expect, test } from "vitest";
import { groupByDrawer, openRuns, settledRuns } from "./history";

const run = (overrides: Partial<AgentRunDto> & { id: string }): AgentRunDto => ({
  kind: "general-agent", status: "succeeded", prompt: "pedido", projectId: null, result: null, error: null,
  createdAt: "2026-12-11T12:00:00.000Z", startedAt: null, finishedAt: null, phase: null, conversationId: null, threadId: "t1", meta: {}, ...overrides,
});

test("as gavetas seguem a situacao; sem situacao vai para Revisadas", () => {
  const runs = [run({ id: "a" }), run({ id: "b" }), run({ id: "c", kind: "save-content" })];
  const by: Record<string, TaskSituation | null> = { a: "to_review", b: "bookmarked", c: null };
  const groups = groupByDrawer(runs, (r) => by[r.id]);
  expect(groups.to_review.map((r) => r.id)).toEqual(["a"]);
  expect(groups.bookmarked.map((r) => r.id)).toEqual(["b"]);
  expect(groups.reviewed.map((r) => r.id)).toEqual(["c"]);
});

test("o que o worker conduz e o que ja pode ser revisto se separam pelo status; aguardando resposta e do segundo grupo", () => {
  const runs = [run({ id: "a", status: "running" }), run({ id: "b", status: "queued" }), run({ id: "c", status: "failed" }), run({ id: "d", status: "awaiting_user" })];
  expect(openRuns(runs).map((r) => r.id)).toEqual(["a", "b"]);
  expect(settledRuns(runs).map((r) => r.id)).toEqual(["c", "d"]);
});
