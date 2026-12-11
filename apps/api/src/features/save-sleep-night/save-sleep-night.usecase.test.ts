import { describe, expect, test } from "vitest";
import { InMemoryArtifactTaskLinkQuery } from "../../api-core/artifacts/testing/in-memory-artifact-task-link.query";
import { createTasksKit, type TasksKitOptions } from "../../api-core/tasks/testing/in-memory-tasks-kit";
import { Artifact, Task } from "@repo/domain";
import { SaveSleepNightUseCase } from "./save-sleep-night.usecase";

const actor = { userId: "auth-user-1" };
// 02/12/2026, 12:00 em Sao Paulo.
const now = new Date("2026-12-02T15:00:00.000Z");

/** A noite real que motivou a spec: deitou 01:44, acordou 05:01, 3h15 de sono, nota 41. */
const night = {
  date: "2026-12-02",
  trackedSleepTime: 195,
  score: 41,
  bedtime: "01:44",
  wakeTime: "05:01",
  deepMinutes: 48,
  lightMinutes: 104,
  remMinutes: 43,
  awakeMinutes: 2,
  restingHeartRateBpm: 75,
  awakenings: 0,
};

function setup(options: TasksKitOptions = {}) {
  const kit = createTasksKit({ ...options, clock: () => now });
  const useCase = new SaveSleepNightUseCase(
    kit.artifactRepository,
    new InMemoryArtifactTaskLinkQuery(kit.database),
    kit.taskRepository,
    kit.createTask,
    kit.batchWriter,
  );
  return { ...kit, useCase };
}

const sleepArtifacts = (artifacts: Artifact[]) => artifacts.filter((artifact) => artifact.type === "sleep");
const sleepTasks = (tasks: Task[]) => tasks.filter((task) => task.kind === "sleep");

describe("primeira gravação de uma noite", () => {
  test("cria o artefato 'Noite de 02/12' e a tarefa 'Dormir', ligados por creates, de quando deitou até quando acordou", async () => {
    const { useCase, artifactRepository, taskRepository } = setup();

    const result = await useCase.execute(night, actor);

    expect(result).toMatchObject({ taskCreated: true, artifactCreated: true });
    const artifact = await artifactRepository.findById(result.artifactId);
    expect(artifact).toMatchObject({ userId: actor.userId, type: "sleep", name: "Noite de 02/12", data: night });
    const task = await taskRepository.findById(result.taskId);
    expect(task).toMatchObject({
      userId: actor.userId,
      actor: "human",
      kind: "sleep",
      name: "Dormir",
      status: undefined,
      // 01:44 e 05:01 em Sao Paulo (UTC-3).
      startedAt: new Date("2026-12-02T04:44:00.000Z"),
      estimatedFinishAt: new Date("2026-12-02T08:01:00.000Z"),
      artifactLinks: [{ artifactId: result.artifactId, relation: "creates", fromRecurrence: false }],
    });
  });

  test("os dois ficam no projeto padrão", async () => {
    const { useCase, artifactRepository, taskRepository } = setup();

    const result = await useCase.execute(night, actor);

    expect((await taskRepository.findById(result.taskId))?.projectId).toBeUndefined();
    expect((await artifactRepository.findById(result.artifactId))?.projectId).toBeUndefined();
  });

  test("a tarefa não nasce com lembretes: a noite já passou", async () => {
    const { useCase, taskRepository } = setup();

    const result = await useCase.execute(night, actor);

    expect((await taskRepository.findById(result.taskId))?.notifyOffsetsMinutes).toEqual([]);
  });

  test("deitou antes da meia-noite: a tarefa começa no dia anterior ao dia em que acordou", async () => {
    const { useCase, taskRepository } = setup();

    const result = await useCase.execute({ ...night, bedtime: "23:10" }, actor);

    expect(await taskRepository.findById(result.taskId)).toMatchObject({
      // 01/12, 23:10 em Sao Paulo, até 02/12, 05:01.
      startedAt: new Date("2026-12-02T02:10:00.000Z"),
      estimatedFinishAt: new Date("2026-12-02T08:01:00.000Z"),
    });
  });

  test("deitou depois da meia-noite: começa no mesmo dia em que acordou", async () => {
    const { useCase, taskRepository } = setup();

    const result = await useCase.execute({ ...night, bedtime: "00:30" }, actor);

    expect((await taskRepository.findById(result.taskId))?.startedAt).toEqual(new Date("2026-12-02T03:30:00.000Z"));
  });

  test("deitou antes da meia-noite na virada de mês: acordou 01/12, a tarefa começa em 30/11", async () => {
    const { useCase, taskRepository } = setup();

    const result = await useCase.execute({ ...night, date: "2026-12-01", bedtime: "23:10" }, actor);

    expect(await taskRepository.findById(result.taskId)).toMatchObject({
      // 30/11, 23:10 em Sao Paulo, até 01/12, 05:01.
      startedAt: new Date("2026-12-01T02:10:00.000Z"),
      estimatedFinishAt: new Date("2026-12-01T08:01:00.000Z"),
    });
  });

  test("deitou antes da meia-noite na virada de ano: acordou 01/01, a tarefa começa em 31/12", async () => {
    const { useCase, taskRepository } = setup();

    const result = await useCase.execute({ ...night, date: "2027-01-01", bedtime: "23:10" }, actor);

    expect(await taskRepository.findById(result.taskId)).toMatchObject({
      startedAt: new Date("2027-01-01T02:10:00.000Z"),
      estimatedFinishAt: new Date("2027-01-01T08:01:00.000Z"),
    });
  });

  test("só o horário em que deitou, sem o de acordar: vale o fallback (termina às 07:00 e começa a duração antes)", async () => {
    const { useCase, taskRepository } = setup();

    const result = await useCase.execute({ date: "2026-12-02", trackedSleepTime: 195, score: 41, bedtime: "01:44" }, actor);

    expect(await taskRepository.findById(result.taskId)).toMatchObject({
      // 07:00 menos 3h15 = 03:45; o `bedtime` dito nao entra na janela (limitacao registrada).
      startedAt: new Date("2026-12-02T06:45:00.000Z"),
      estimatedFinishAt: new Date("2026-12-02T10:00:00.000Z"),
    });
    expect((await taskRepository.findById(result.taskId))?.startedAt).not.toEqual(new Date("2026-12-02T04:44:00.000Z"));
  });

  test("só com o horário em que acordou, a tarefa termina nele e começa a duração do sono antes", async () => {
    const { useCase, taskRepository } = setup();

    const result = await useCase.execute({ date: "2026-12-02", trackedSleepTime: 195, score: 41, wakeTime: "05:01" }, actor);

    expect(await taskRepository.findById(result.taskId)).toMatchObject({
      // 05:01 menos 3h15 = 01:46.
      startedAt: new Date("2026-12-02T04:46:00.000Z"),
      estimatedFinishAt: new Date("2026-12-02T08:01:00.000Z"),
    });
  });

  test("sem horário nenhum, a tarefa termina às 07:00 do dia em que acordou e começa a duração do sono antes", async () => {
    const { useCase, taskRepository } = setup();

    const result = await useCase.execute({ date: "2026-12-02", trackedSleepTime: 450, score: 87 }, actor);

    expect(await taskRepository.findById(result.taskId)).toMatchObject({
      // 07:00 menos 7h30 = 23:30 de 01/12.
      startedAt: new Date("2026-12-02T02:30:00.000Z"),
      estimatedFinishAt: new Date("2026-12-02T10:00:00.000Z"),
    });
  });

  test("os campos que não vieram ficam ausentes no artefato", async () => {
    const { useCase, artifactRepository } = setup();

    const result = await useCase.execute({ date: "2026-12-02", trackedSleepTime: 195, score: 41, deepMinutes: 0 }, actor);

    expect((await artifactRepository.findById(result.artifactId))?.data).toEqual({
      date: "2026-12-02",
      trackedSleepTime: 195,
      score: 41,
      deepMinutes: 0,
    });
  });

  test("o modelo que escreveu fica no artefato", async () => {
    const { useCase, artifactRepository } = setup();

    const result = await useCase.execute(night, actor, { provider: "openai", model: "gpt-6.2-sol" });

    expect(await artifactRepository.findById(result.artifactId)).toMatchObject({
      model: { provider: "openai", model: "gpt-6.2-sol" },
    });
  });
});

describe("salvar de novo a mesma data", () => {
  test("atualiza o mesmo artefato e reposiciona a mesma tarefa, sem criar outros", async () => {
    const { useCase, artifactRepository, taskRepository, database } = setup();
    const first = await useCase.execute(night, actor);

    const corrected = { date: "2026-12-02", trackedSleepTime: 200, score: 44, bedtime: "01:40", wakeTime: "05:00", deepMinutes: 50 };
    const second = await useCase.execute(corrected, actor);

    expect(second).toEqual({ taskId: first.taskId, artifactId: first.artifactId, taskCreated: false, artifactCreated: false });
    // Os dados da noite sao substituidos: o que a segunda gravacao nao trouxe some.
    expect((await artifactRepository.findById(first.artifactId))?.data).toEqual(corrected);
    expect(await taskRepository.findById(first.taskId)).toMatchObject({
      startedAt: new Date("2026-12-02T04:40:00.000Z"),
      estimatedFinishAt: new Date("2026-12-02T08:00:00.000Z"),
      artifactLinks: [{ artifactId: first.artifactId, relation: "creates", fromRecurrence: false }],
    });
    expect(sleepArtifacts(database.artifacts)).toHaveLength(1);
    expect(sleepTasks(database.tasks)).toHaveLength(1);
  });

  test("mantém o nome que a pessoa deu ao artefato", async () => {
    const { useCase, artifactRepository } = setup();
    const first = await useCase.execute(night, actor);
    const stored = await artifactRepository.findById(first.artifactId);
    if (!stored) throw new Error("a noite não foi criada");
    await artifactRepository.update(stored.revise({ name: "A pior noite do mês" }), actor.userId, stored.revision);

    await useCase.execute({ ...night, score: 45 }, actor);

    expect(await artifactRepository.findById(first.artifactId)).toMatchObject({ name: "A pior noite do mês", data: { score: 45 } });
  });

  test("a noite repetida já guardada com o horário original não duplica nem muda de lugar", async () => {
    const { useCase, taskRepository, database } = setup();
    const first = await useCase.execute(night, actor);

    await useCase.execute(night, actor);

    expect(await taskRepository.findById(first.taskId)).toMatchObject({
      startedAt: new Date("2026-12-02T04:44:00.000Z"),
      estimatedFinishAt: new Date("2026-12-02T08:01:00.000Z"),
    });
    expect(sleepTasks(database.tasks)).toHaveLength(1);
  });

  test("duas gravações ao mesmo tempo da mesma data não criam duas noites", async () => {
    const { useCase, database } = setup();

    const [first, second] = await Promise.all([useCase.execute(night, actor), useCase.execute({ ...night, score: 42 }, actor)]);

    expect(second.artifactId).toBe(first.artifactId);
    expect(sleepArtifacts(database.artifacts)).toHaveLength(1);
    expect(sleepTasks(database.tasks)).toHaveLength(1);
  });

  test("se a pessoa apagou a tarefa 'Dormir', ela volta ligada ao mesmo artefato", async () => {
    const { useCase, taskRepository, database } = setup();
    const first = await useCase.execute(night, actor);
    await taskRepository.delete(first.taskId, actor.userId);

    const second = await useCase.execute(night, actor);

    expect(second).toMatchObject({ artifactId: first.artifactId, artifactCreated: false, taskCreated: true });
    expect(second.taskId).not.toBe(first.taskId);
    expect(await taskRepository.findById(second.taskId)).toMatchObject({
      kind: "sleep",
      artifactLinks: [{ artifactId: first.artifactId, relation: "creates", fromRecurrence: false }],
    });
    expect(sleepArtifacts(database.artifacts)).toHaveLength(1);
  });
});

describe("o que não é a mesma noite", () => {
  test("outra data cria outro artefato e outra tarefa", async () => {
    const { useCase, database } = setup();
    const first = await useCase.execute(night, actor);

    const second = await useCase.execute({ ...night, date: "2026-12-01", trackedSleepTime: 199, score: 40 }, actor);

    expect(second).toMatchObject({ taskCreated: true, artifactCreated: true });
    expect(second.artifactId).not.toBe(first.artifactId);
    expect(sleepArtifacts(database.artifacts).map((artifact) => artifact.name).sort()).toEqual(["Noite de 01/12", "Noite de 02/12"]);
    expect(sleepTasks(database.tasks)).toHaveLength(2);
  });

  test("a mesma data de outro dono não é tocada", async () => {
    const other = Artifact.create({ id: "dela", userId: "outra-pessoa", type: "sleep", name: "Noite de 02/12", data: { ...night } });
    const { useCase, artifactRepository } = setup({ artifacts: [other] });

    const result = await useCase.execute(night, actor);

    expect(result.artifactCreated).toBe(true);
    expect(result.artifactId).not.toBe("dela");
    expect(await artifactRepository.findById("dela")).toMatchObject({ data: night, revision: 1 });
  });

  test("um sono antigo, sem data, não é reconhecido como a noite", async () => {
    const legacy = Artifact.create({ id: "antigo", userId: actor.userId, type: "sleep", data: { trackedSleepTime: 450, score: 87 } });
    const { useCase, database } = setup({ artifacts: [legacy] });

    const result = await useCase.execute(night, actor);

    expect(result.artifactCreated).toBe(true);
    expect(sleepArtifacts(database.artifacts)).toHaveLength(2);
  });
});
