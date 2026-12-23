import { describe, expect, test } from "vitest";
import { Artifact, Task, Recurrence } from "@repo/domain";
import { projectFixture } from "../projects/testing/project-fixture";
import { toArtifactDto, toArtifactTaskLinkDto } from "./artifact.dto";
import { toTaskCardDto, toTaskDto } from "./task.dto";

const userId = "auth-user-1";
const startedAt = new Date("2026-08-17T15:00:00.000Z");
const rule = { frequency: "daily" as const, interval: 1, timeOfDay: "12:00", timeZone: "America/Sao_Paulo", startsOn: "2026-08-01" };
const series = Recurrence.create({ id: "rec-1", userId, rule, template: { name: "Almoço" } });
const project = projectFixture("project-1", "diario", true);
const occurrence = { recurrenceId: "rec-1", occurrenceOn: "2026-08-17", detached: false };

function artifact(id: string, body = id): Artifact {
  return Artifact.rehydrate({
    id,
    userId,
    name: `Nota ${id}`,
    type: "text",
    schemaVersion: 1,
    data: { body },
    tags: ["casa"],
    revision: 2,
    createdAt: new Date("2026-08-01T10:00:00.000Z"),
    updatedAt: new Date("2026-08-02T10:00:00.000Z"),
  });
}

describe("toTaskCardDto", () => {
  test("carries the project of the task as an id, a name, the personal flag and the mark in use", () => {
    const task = Task.create({ userId, name: "Ler", startedAt });
    const mark = { glyph: "rocket", glyphChosen: true, hue: 77, color: "amber" };
    const named = { id: "project-2", name: "timeline_project", personal: false, ...mark, extra: "ignored" };

    expect(toTaskCardDto({ task, project: named, artifactTypes: [] }).project).toEqual({
      id: "project-2",
      name: "timeline_project",
      personal: false,
      ...mark,
    });
    expect(toTaskDto(task, project).project).toEqual(project);
  });

  test("maps a reference task as it is stored, without a status", () => {
    const now = new Date("2026-08-10T12:00:00.000Z");
    const task = Task.create({
      id: "task-1", userId, name: "Reunião", description: "Semanal", location: "Sala 3, Av. Paulista, São Paulo", startedAt,
      tags: ["trabalho"], now,
    });

    const card = toTaskCardDto({ task, project, artifactTypes: ["text", "food"] });

    expect(card).toEqual({
      id: "task-1",
      actor: "human",
      kind: "common",
      priority: "medium",
      name: "Reunião",
      description: "Semanal",
      project,
      location: "Sala 3, Av. Paulista, São Paulo",
      startedAt: "2026-08-17T15:00:00.000Z",
      estimatedFinishAt: "2026-08-17T16:00:00.000Z",
      finishedAt: undefined,
      longRunning: false,
      notifyOffsetsMinutes: [5],
      tags: ["trabalho"],
      artifactTypes: ["text", "food"],
      origin: "person",
      revision: 1,
      createdAt: "2026-08-10T12:00:00.000Z",
      updatedAt: "2026-08-10T12:00:00.000Z",
    });
    expect(card).not.toHaveProperty("parentTaskId");
    expect(card).not.toHaveProperty("status");
    expect(card).not.toHaveProperty("recurrence");
    expect(card).not.toHaveProperty("missed");
  });

  test("the wire keeps actor human, and no field of an agent request reaches the card", () => {
    const task = Task.create({ userId, name: "Almoço", startedAt, data: { route: "hermes", mode: "hermes", model: { provider: "anthropic", model: "m", effort: "high" } } });

    const card = toTaskCardDto({ task, project, artifactTypes: [] });

    expect(card.actor).toBe("human");
    for (const gone of ["model", "hermes", "local", "schedule", "attempt", "situation"]) expect(card, gone).not.toHaveProperty(gone);
  });

  test("maps a tracked task without dates, with its status and its main task", () => {
    const task = Task.rehydrate({
      id: "task-1",
      userId,
      kind: "common",
      status: "reserved",
      priority: "urgent",
      name: "Projeto",
      longRunning: true,
      finishedAt: startedAt,
      parentId: "p1",
      revision: 4,
      createdAt: new Date("2026-08-01T10:00:00.000Z"),
      updatedAt: new Date("2026-08-02T10:00:00.000Z"),
    });

    const card = toTaskCardDto({ task, project, artifactTypes: [] });

    expect(card).toMatchObject({
      status: "reserved",
      priority: "urgent",
      longRunning: true,
      finishedAt: "2026-08-17T15:00:00.000Z",
      parentTaskId: "p1",
      notifyOffsetsMinutes: [],
      revision: 4,
      createdAt: "2026-08-01T10:00:00.000Z",
      updatedAt: "2026-08-02T10:00:00.000Z",
    });
    expect(card).not.toHaveProperty("location");
    expect(card.startedAt).toBeUndefined();
    expect(card.estimatedFinishAt).toBeUndefined();
  });

  test("shows the series of an occurrence, with its rule and whether it was detached", () => {
    const task = Task.create({ userId, name: "Almoço", startedAt, occurrence: { ...occurrence, detached: true } });

    const card = toTaskCardDto({ task, project, artifactTypes: [], recurrence: series });

    expect(card.recurrence).toEqual({ id: "rec-1", occurrenceOn: "2026-08-17", detached: true, rule });
  });

  test("leaves the series out when the task is not an occurrence or the series was not loaded", () => {
    const plain = Task.create({ userId, name: "Almoço", startedAt });
    const orphan = Task.create({ userId, name: "Almoço", startedAt, occurrence });

    expect(toTaskCardDto({ task: plain, project, artifactTypes: [], recurrence: series })).not.toHaveProperty("recurrence");
    expect(toTaskCardDto({ task: orphan, project, artifactTypes: [] })).not.toHaveProperty("recurrence");
  });

  test("the lists of the dto are copies of the lists of the task", () => {
    const task = Task.rehydrate({
      id: "task-1", userId, kind: "common", name: "x", startedAt, subtaskIds: ["s1"], notifyOffsetsMinutes: [5], revision: 1,
      createdAt: startedAt, updatedAt: startedAt,
    });

    const dto = toTaskDto(task, project);
    dto.subtaskIds.push("s2");
    dto.notifyOffsetsMinutes.push(10);

    expect(task.subtaskIds).toEqual(["s1"]);
    expect(task.notifyOffsetsMinutes).toEqual([5]);
  });
});

describe("toTaskDto", () => {
  const linked = Task.rehydrate({
    id: "task-1",
    userId,
    kind: "common",
    name: "Reunião",
    startedAt,
    artifactLinks: [
      { artifactId: "b", relation: "uses", fromRecurrence: true },
      { artifactId: "gone", relation: "creates", fromRecurrence: false },
      { artifactId: "a", relation: "creates", fromRecurrence: false },
    ],
    parentId: "p1",
    subtaskIds: ["s1", "s2"],
    revision: 1,
    createdAt: startedAt,
    updatedAt: startedAt,
  });

  test("returns the artifacts in the order of the links, whatever the order they were loaded in", () => {
    const dto = toTaskDto(linked, project, [artifact("a"), artifact("b")]);

    expect(dto.artifacts.map((entry) => [entry.artifact.id, entry.relation, entry.fromRecurrence])).toEqual([
      ["b", "uses", true],
      ["a", "creates", false],
    ]);
    expect(dto.artifactTypes).toEqual(["text", "text"]);
  });

  test("an artifact that was deleted simply does not appear", () => {
    const dto = toTaskDto(linked, project, [artifact("a")]);

    expect(dto.artifacts.map((entry) => entry.artifact.id)).toEqual(["a"]);
    expect(dto.artifactTypes).toEqual(["text"]);
  });

  test("the artifacts inside a task come without the list of tasks they appear in", () => {
    const [entry] = toTaskDto(linked, project, [artifact("a", "corpo")]).artifacts;

    expect(entry?.artifact).toEqual({
      id: "a",
      name: "Nota a",
      type: "text",
      schemaVersion: 1,
      data: { body: "corpo" },
      global: false,
      derived: false,
      origin: "person",
      tags: ["casa"],
      revision: 2,
      createdAt: "2026-08-01T10:00:00.000Z",
      updatedAt: "2026-08-02T10:00:00.000Z",
    });
  });

  test("adds the subtasks to the card fields", () => {
    const dto = toTaskDto(linked, project);

    expect(dto).toMatchObject({ id: "task-1", name: "Reunião", parentTaskId: "p1", subtaskIds: ["s1", "s2"], revision: 1 });
    expect(dto.artifacts).toEqual([]);
    expect(dto.artifactTypes).toEqual([]);
    expect(dto).not.toHaveProperty("recurrence");
  });

  test("includes the series when the task is an occurrence", () => {
    const task = Task.create({ userId, name: "Almoço", startedAt, occurrence });

    expect(toTaskDto(task, project, [], series).recurrence).toEqual({ id: "rec-1", occurrenceOn: "2026-08-17", detached: false, rule });
  });
});

describe("toArtifactDto", () => {
  test("lists the tasks the artifact appears in when they are given, even if none", () => {
    const withTasks = toArtifactDto(artifact("a"), [
      { taskId: "e1", relation: "creates", name: "Reunião", kind: "common", startedAt, estimatedFinishAt: startedAt, origin: "person" },
      { taskId: "e2", relation: "uses", name: "Projeto", kind: "common", origin: "tool" },
    ]);

    expect(withTasks.tasks).toEqual([
      {
        taskId: "e1",
        relation: "creates",
        name: "Reunião",
        actor: "human",
        kind: "common",
        startedAt: "2026-08-17T15:00:00.000Z",
        estimatedFinishAt: "2026-08-17T15:00:00.000Z",
        origin: "person",
      },
      { taskId: "e2", relation: "uses", name: "Projeto", actor: "human", kind: "common", origin: "tool" },
    ]);
    expect(toArtifactDto(artifact("a"), []).tasks).toEqual([]);
    expect(toArtifactDto(artifact("a"))).not.toHaveProperty("tasks");
  });

  test("marks global artifacts and derived copies", () => {
    const totals = { totalCaloriesKcal: 0, totalProteinGrams: 0, totalCarbohydrateGrams: 0, totalFatGrams: 0, totalFiberGrams: 0 };
    const global = Artifact.create({ type: "food", name: "Banana", data: { description: "banana", items: [], totals } });
    const copy = global.copyForTask(userId, "1 unidade");

    expect(toArtifactDto(global)).toMatchObject({ global: true, derived: false, type: "food" });
    expect(toArtifactDto(copy)).toMatchObject({ global: false, derived: true, data: { quantity: "1 unidade" } });
  });

  test("a link without dates has no date keys", () => {
    const link = toArtifactTaskLinkDto({ taskId: "e1", relation: "updates", name: "Pedido", kind: "common", origin: "model" });

    expect(link).toEqual({ taskId: "e1", relation: "updates", name: "Pedido", actor: "human", kind: "common", origin: "model" });
    expect(link).not.toHaveProperty("startedAt");
  });
});

describe("the agent run that created the record", () => {
  test("the task card and the task carry createdByRunId, and never the idempotency key", () => {
    const task = Task.create({ userId, name: "Ler", startedAt, createdByRunId: "run-1", idempotencyKey: "run-1:call-1" });

    const card = toTaskCardDto({ task, project, artifactTypes: [] });
    const full = toTaskDto(task, project);

    expect(card.createdByRunId).toBe("run-1");
    expect(full.createdByRunId).toBe("run-1");
    expect(JSON.stringify(card)).not.toContain("run-1:call-1");
  });

  test("a task made by a person has no createdByRunId", () => {
    const task = Task.create({ userId, name: "Ler", startedAt });

    expect("createdByRunId" in toTaskCardDto({ task, project, artifactTypes: [] })).toBe(false);
  });

  test("the artifact carries createdByRunId, and never the idempotency key", () => {
    const created = Artifact.create({ userId, data: { body: "a" }, createdByRunId: "run-2", idempotencyKey: "k-secret" });

    const dto = toArtifactDto(created);

    expect(dto.createdByRunId).toBe("run-2");
    expect(JSON.stringify(dto)).not.toContain("k-secret");
    expect("createdByRunId" in toArtifactDto(artifact("a1"))).toBe(false);
  });
});
