import { Artifact, Task, type CreatedByRunQuery, type ProjectDetails } from "@repo/domain";
import { describe, expect, test, vi } from "vitest";
import type { AgentRunRecord, AgentRuntimeClient } from "../../api-core/agent-runs/agent-runtime-client";
import { GetAgentRunUseCase } from "./get-agent-run.usecase";

const actor = { userId: "u1" };
const project = {
  id: "p1", name: "Casa", personal: false, glyph: "wave", glyphChosen: false, hue: null, description: "",
  automatic: { glyph: "wave", hue: null }, createdAt: new Date(0), updatedAt: new Date(0),
} as ProjectDetails;

const record = (overrides: Partial<AgentRunRecord> = {}): AgentRunRecord => ({
  id: "run-1", userId: "u1", kind: "general-agent", status: "succeeded", prompt: "pinte a sala", projectId: "p1",
  result: { text: "feito" }, error: null, createdAt: new Date("2026-12-11T12:00:00Z"), startedAt: new Date("2026-12-11T12:00:01Z"),
  finishedAt: new Date("2026-12-11T12:00:05Z"), phase: null, conversationId: null, threadId: "t1", meta: {}, ...overrides,
});

function build(run: AgentRunRecord | undefined) {
  const runtime = { getRun: vi.fn(async () => run) } as unknown as AgentRuntimeClient;
  const task = Task.create({ userId: "u1", name: "Comprar tinta", status: "todo", projectId: "p1", createdByRunId: "run-1", idempotencyKey: "k" });
  const artifact = Artifact.create({ userId: "u1", name: "Lista", data: { body: "branco" }, createdByRunId: "run-1", idempotencyKey: "a" });
  const calls: string[] = [];
  const createdByRun: CreatedByRunQuery = {
    taskIdsOf: vi.fn(async () => (calls.push("taskIds"), [task.id])),
    artifactIdsOf: vi.fn(async () => (calls.push("artifactIds"), [artifact.id])),
  };
  const taskCards = { cardsOf: vi.fn(async () => (calls.push("cards"), [{ task, project: { ...project }, artifactTypes: [] }])) };
  const artifacts = { findByIds: vi.fn(async () => (calls.push("artifacts"), [artifact])) };
  const projects = { find: vi.fn(async () => (calls.push("project"), project)) };
  return { useCase: new GetAgentRunUseCase(runtime, projects, createdByRun, taskCards, artifacts), runtime, createdByRun, taskCards, artifacts, projects, task, artifact, calls };
}

describe("o detalhe de uma execucao de agente", () => {
  test("junta a execucao, o projeto e o que ela criou, cada um de uma consulta propria", async () => {
    const { useCase, createdByRun, taskCards, artifacts, projects, task, artifact } = build(record());

    const detail = await useCase.execute("run-1", actor);

    expect(detail).toMatchObject({ id: "run-1", status: "succeeded", prompt: "pinte a sala", projectId: "p1", result: { text: "feito" } });
    expect(detail.project).toMatchObject({ id: "p1", name: "Casa" });
    expect(detail.tasks.map((card) => card.id)).toEqual([task.id]);
    expect(detail.tasks[0]).toMatchObject({ createdByRunId: "run-1" });
    expect(detail.artifacts.map((item) => item.id)).toEqual([artifact.id]);
    expect(detail.artifacts[0]).toMatchObject({ createdByRunId: "run-1" });
    // A posse e conferida em app.db pelo usuario e pela execucao, nunca so pelo id da execucao.
    expect(createdByRun.taskIdsOf).toHaveBeenCalledWith("u1", "run-1");
    expect(createdByRun.artifactIdsOf).toHaveBeenCalledWith("u1", "run-1");
    expect(projects.find).toHaveBeenCalledWith("u1", "p1");
    expect(taskCards.cardsOf).toHaveBeenCalledWith([task.id]);
    expect(artifacts.findByIds).toHaveBeenCalledWith([artifact.id]);
  });

  test("uma execucao sem projeto nao consulta o projeto", async () => {
    const { useCase, projects } = build(record({ projectId: null }));

    const detail = await useCase.execute("run-1", actor);

    expect(detail.project).toBeNull();
    expect(projects.find).not.toHaveBeenCalled();
  });

  test("sem a execucao (nao existe ou e de outro usuario) e 404 e nenhuma consulta de app.db roda", async () => {
    const { useCase, createdByRun } = build(undefined);

    await expect(useCase.execute("run-1", actor)).rejects.toMatchObject({ status: 404 });
    expect(createdByRun.taskIdsOf).not.toHaveBeenCalled();
  });
});
