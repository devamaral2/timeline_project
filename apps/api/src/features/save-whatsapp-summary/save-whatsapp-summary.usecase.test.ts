import { expect, test } from "vitest";
import { RecordingSavedContentRuns } from "../../api-core/saved-content/testing/recording-saved-content-runs";
import { InMemoryTaskCardQuery } from "../../api-core/tasks/testing/in-memory-task-card.query";
import { createTasksKit, type TasksKitOptions } from "../../api-core/tasks/testing/in-memory-tasks-kit";
import { Artifact, Task } from "@repo/domain";
import { DailyReadingGate } from "../../api-core/tasks/daily-reading.gate";
import { SaveWhatsAppSummaryUseCase } from "./save-whatsapp-summary.usecase";

const actor = { userId: "auth-user-1" };
// 17/08/2026, 12:00 em Sao Paulo.
const now = new Date("2026-08-17T15:00:00.000Z");
// 17/08/2026, 18:00 em Sao Paulo.
const sixPm = new Date("2026-08-17T21:00:00.000Z");

const summary = {
  title: "Conversas de hoje",
  markdown: "## Pedem resposta\n\n### Família\nDe: Mãe · 09:12\nConfirmar o almoço.\n\n[Abrir no WhatsApp](https://wa.me/5511999990001)",
};

function setup(options: TasksKitOptions = {}) {
  const kit = createTasksKit({ ...options, clock: () => now });
  const gate = new DailyReadingGate(
    new InMemoryTaskCardQuery(kit.database),
    kit.artifactRepository,
    kit.artifactBuilder,
    kit.createTask,
    kit.batchWriter,
    { materialize: async () => undefined },
    () => now,
  );
  const runs = new RecordingSavedContentRuns();
  const useCase = new SaveWhatsAppSummaryUseCase(gate, runs);
  return { ...kit, useCase, runs };
}

function task(id: string, startedAt: string, overrides: Partial<Parameters<typeof Task.create>[0]> = {}): Task {
  return Task.create({ id, userId: actor.userId, name: "Leitura diária", startedAt: new Date(startedAt), ...overrides });
}

const bodyOf = (artifact: Artifact | null) => (artifact?.data as { body?: string } | undefined)?.body;

test("sem a leitura do dia, ela nasce a fazer às 18h com o resumo do WhatsApp como artefato", async () => {
  const { useCase, taskRepository, artifactRepository, database, runs, batchWriter } = setup();
  const commitsAtBegin: number[] = [];
  runs.onBegin = () => commitsAtBegin.push(batchWriter.commits.length);

  const result = await useCase.execute(summary, actor);

  expect(result).toMatchObject({ taskCreated: true, artifactCreated: true });
  const created = await taskRepository.findById(result.taskId);
  expect(created).toMatchObject({
    userId: actor.userId,
    actor: "human",
    name: "Leitura diária",
    status: "todo",
    startedAt: sixPm,
    artifactLinks: [{ artifactId: result.artifactId, relation: "creates", fromRecurrence: false }],
  });
  const artifact = await artifactRepository.findById(result.artifactId);
  expect(artifact).toMatchObject({ userId: actor.userId, type: "whatsapp_summary", name: "Conversas de hoje" });
  expect(bodyOf(artifact)).toBe(`${summary.markdown}\n`);

  // A execução vem antes da gravação (D11), fecha com onde o resumo caiu e não deixa tarefa de agente.
  expect(commitsAtBegin).toEqual([0]);
  expect(runs.begun).toEqual([{ userId: actor.userId, runId: "run-1", payload: { source: "whatsapp-summary", title: "Conversas de hoje" } }]);
  expect(runs.finished).toEqual([{ runId: "run-1", place: { readingTaskId: result.taskId, artifactId: result.artifactId } }]);
  expect(database.tasks).toHaveLength(1);
  expect(artifact?.createdByRunId).toBe("run-1");
});

test("salvar de novo no mesmo dia atualiza o mesmo resumo e devolve a leitura para a fazer", async () => {
  const { useCase, taskRepository, artifactRepository, database } = setup();
  const first = await useCase.execute(summary, actor);
  const reading = await taskRepository.findById(first.taskId);
  if (!reading) throw new Error("a leitura do dia não foi criada");
  await taskRepository.update(reading.revise({ status: "done", finishedAt: now }, now), actor.userId, reading.revision);

  const second = await useCase.execute({ ...summary, markdown: "## Para saber\n- **Condomínio:** água na quinta." }, actor);

  expect(second).toEqual({ taskId: first.taskId, artifactId: first.artifactId, taskCreated: false, artifactCreated: false });
  const revised = await taskRepository.findById(first.taskId);
  expect(revised).toMatchObject({ status: "todo" });
  expect(revised?.finishedAt).toBeUndefined();
  const artifact = await artifactRepository.findById(first.artifactId);
  expect(artifact).toMatchObject({ type: "whatsapp_summary" });
  expect(bodyOf(artifact)).toBe("## Para saber\n- **Condomínio:** água na quinta.\n");
  expect(database.artifacts.filter((candidate) => candidate.type === "whatsapp_summary")).toHaveLength(1);
  expect(database.tasks).toHaveLength(1);
});

test("o resumo entra ao lado da página já guardada, sem mexer nela", async () => {
  const page = { artifactId: "pauta", relation: "uses" as const, fromRecurrence: false };
  const { useCase, taskRepository } = setup({
    tasks: [task("hoje", "2026-08-17T11:00:00.000Z", { artifactLinks: [page] })],
    artifacts: [Artifact.create({ id: "pauta", userId: actor.userId, data: { body: "pauta" } })],
  });

  const result = await useCase.execute(summary, actor);

  expect(result).toMatchObject({ taskId: "hoje", taskCreated: false, artifactCreated: true });
  expect(await taskRepository.findById("hoje")).toMatchObject({
    artifactLinks: [page, { artifactId: result.artifactId, relation: "creates", fromRecurrence: false }],
    revision: 2,
  });
});

test("o modelo que escreveu fica no artefato", async () => {
  const { useCase, artifactRepository } = setup();

  const result = await useCase.execute(summary, actor, { provider: "openai", model: "gpt-6.2-sol" });

  expect(await artifactRepository.findById(result.artifactId)).toMatchObject({
    model: { provider: "openai", model: "gpt-6.2-sol" },
  });
});

test("a gravação que falha fecha a execução como falha", async () => {
  const { useCase, runs, batchWriter } = setup();
  batchWriter.commit = async () => {
    throw new Error("banco fora do ar");
  };

  await expect(useCase.execute(summary, actor)).rejects.toThrow("banco fora do ar");

  expect(runs.finished).toEqual([]);
  expect(runs.failed).toEqual([{ runId: "run-1", message: "The content could not be saved" }]);
});
