import { expect, test } from "vitest";
import { InMemoryTaskRelations } from "../../api-core/tasks/testing/in-memory-task-relations";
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
  const relations = new InMemoryTaskRelations();
  const useCase = new SaveWhatsAppSummaryUseCase(gate, relations);
  return { ...kit, useCase, relations };
}

function task(id: string, startedAt: string, overrides: Partial<Parameters<typeof Task.create>[0]> = {}): Task {
  return Task.create({ id, userId: actor.userId, name: "Leitura diária", startedAt: new Date(startedAt), ...overrides });
}

const withoutSaves = (tasks: Task[]) => tasks.filter((candidate) => candidate.kind !== "save_content");

const bodyOf = (artifact: Artifact | null) => (artifact?.data as { body?: string } | undefined)?.body;

test("sem a leitura do dia, ela nasce a fazer às 18h com o resumo do WhatsApp como artefato", async () => {
  const { useCase, taskRepository, artifactRepository, database, relations } = setup();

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

  const saves = database.tasks.filter((candidate) => candidate.kind === "save_content");
  expect(saves).toHaveLength(1);
  expect(saves[0]).toMatchObject({
    name: "Resumo do WhatsApp: Conversas de hoje",
    status: "completed",
    data: { source: "whatsapp" },
    artifactLinks: [{ artifactId: result.artifactId, relation: "creates", fromRecurrence: false }],
  });
  expect(relations.recorded).toEqual([
    { fromTaskId: saves[0]?.id, toTaskId: result.taskId, relation: "generates" },
  ]);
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
  expect(withoutSaves(database.tasks)).toHaveLength(1);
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
