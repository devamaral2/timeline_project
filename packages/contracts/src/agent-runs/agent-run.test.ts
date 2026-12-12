import { expect, test } from "vitest";
import {
  agentRunDetailSchema,
  agentRunSchema,
  agentRunUpdatesPageSchema,
  cancelAgentRunResultSchema,
  createAgentRunInputSchema,
} from "../schemas";
import { AGENT_RUN_STATUSES, isFinishedAgentRun } from "./agent-run-status";

const run = {
  id: "run-1",
  kind: "general-agent",
  status: "running",
  prompt: "organize a semana",
  projectId: null,
  result: null,
  error: null,
  createdAt: "2026-12-11T12:00:00.000Z",
  startedAt: "2026-12-11T12:00:01.000Z",
  finishedAt: null,
};

test("uma execucao em andamento e uma que acabou tem a mesma forma, com datas nulas onde nao chegou", () => {
  expect(agentRunSchema.parse(run)).toEqual(run);
  const done = { ...run, status: "succeeded", result: { text: "feito" }, finishedAt: "2026-12-11T12:00:09.000Z" };
  expect(agentRunSchema.parse(done)).toEqual(done);
  expect(agentRunSchema.safeParse({ ...run, status: "paused" }).success).toBe(false);
  expect(agentRunSchema.safeParse({ ...run, userId: "u1" }).success).toBe(false);
});

test("o detalhe leva o projeto e o que a execucao criou", () => {
  const detail = { ...run, project: null, tasks: [], artifacts: [] };
  expect(agentRunDetailSchema.parse(detail)).toEqual(detail);
  expect(agentRunDetailSchema.safeParse({ ...detail, tasks: [{ id: "x" }] }).success).toBe(false);
});

test("o pedido de criacao exige o texto e aceita o projeto", () => {
  expect(createAgentRunInputSchema.parse({ prompt: "  oi  " })).toEqual({ prompt: "oi" });
  expect(createAgentRunInputSchema.parse({ prompt: "oi", projectId: "p1" })).toEqual({ prompt: "oi", projectId: "p1" });
  expect(createAgentRunInputSchema.safeParse({ prompt: "   " }).success).toBe(false);
  expect(createAgentRunInputSchema.safeParse({ prompt: "oi", userId: "u2" }).success).toBe(false);
});

test("uma pagina de atualizacoes traz o cursor e se a execucao acabou", () => {
  const page = {
    items: [{ seq: 3, type: "text", at: "2026-12-11T12:00:02.000Z", data: { delta: "oi" } }],
    cursor: 3,
    finished: false,
  };
  expect(agentRunUpdatesPageSchema.parse(page)).toEqual(page);
  expect(agentRunUpdatesPageSchema.safeParse({ ...page, items: [{ ...page.items[0], seq: 0 }] }).success).toBe(false);
});

test("o resultado do cancelamento diz a espera de pior caso", () => {
  expect(cancelAgentRunResultSchema.parse({ outcome: "requested", maxLatencyMs: 20_000 })).toEqual({
    outcome: "requested",
    maxLatencyMs: 20_000,
  });
  expect(cancelAgentRunResultSchema.safeParse({ outcome: "queued", maxLatencyMs: 0 }).success).toBe(false);
});

test("so tres estados fecham a execucao", () => {
  expect(AGENT_RUN_STATUSES.filter(isFinishedAgentRun)).toEqual(["succeeded", "failed", "cancelled"]);
});
