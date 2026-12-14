import { describe, expect, test } from "vitest";
import { Task } from "@repo/domain";
import { InMemoryTaskCardQuery } from "../../api-core/tasks/testing/in-memory-task-card.query";
import { InMemoryTaskDatabase } from "../../api-core/tasks/testing/in-memory-task-database";
import { ListReferenceTasksUseCase, MAX_REFERENCE_TASKS } from "./list-reference-tasks.usecase";

const actor = { userId: "auth-user-1" };
const at = (iso: string) => new Date(iso);

const reference = (id: string, startedAt: string, overrides: Partial<Parameters<typeof Task.create>[0]> = {}) =>
  Task.create({ id, userId: actor.userId, name: id, startedAt: at(startedAt), ...overrides });

async function list(tasks: Task[], from: string): Promise<string[]> {
  const useCase = new ListReferenceTasksUseCase(new InMemoryTaskCardQuery(new InMemoryTaskDatabase(tasks)));
  return (await useCase.execute({ from: at(from) }, actor)).map((card) => card.id);
}

describe("a lista Sem status", () => {
  test("so as tarefas de referencia do usuario, de `from` em diante, pelo inicio crescente", async () => {
    const ids = await list(
      [
        reference("late", "2026-08-20T12:00:00.000Z"),
        reference("early", "2026-08-17T12:00:00.000Z"),
        reference("yesterday", "2026-08-16T12:00:00.000Z"),
        reference("theirs", "2026-08-18T12:00:00.000Z", { userId: "someone-else" }),
        Task.create({ id: "todo", userId: actor.userId, name: "A fazer", status: "todo", startedAt: at("2026-08-18T12:00:00.000Z") }),
        Task.create({ id: "reserved", userId: actor.userId, name: "Guardada", status: "reserved" }),
      ],
      "2026-08-17T00:00:00.000Z",
    );

    expect(ids).toEqual(["early", "late"]);
  });

  test("o inicio igual a `from` entra", async () => {
    expect(await list([reference("same", "2026-08-17T00:00:00.000Z")], "2026-08-17T00:00:00.000Z")).toEqual(["same"]);
  });

  test("devolve no maximo 200", async () => {
    const many = Array.from({ length: MAX_REFERENCE_TASKS + 5 }, (_, index) =>
      reference(`t${String(index).padStart(3, "0")}`, new Date(Date.UTC(2026, 7, 17, 0, index)).toISOString()),
    );

    const ids = await list(many, "2026-08-17T00:00:00.000Z");

    expect(ids).toHaveLength(MAX_REFERENCE_TASKS);
    expect(ids[0]).toBe("t000");
  });

  test("gera as series do usuario antes de ler e passa o dono para a consulta", async () => {
    const calls: string[] = [];
    const useCase = new ListReferenceTasksUseCase(
      {
        reference: async (params) => {
          calls.push(`reference ${params.userId} ${params.from.toISOString()} ${params.limit}`);
          return [];
        },
      },
      { materialize: async (userId) => void calls.push(`materialize ${userId}`) },
    );

    await useCase.execute({ from: at("2026-08-17T00:00:00.000Z") }, actor);

    expect(calls).toEqual(["materialize auth-user-1", "reference auth-user-1 2026-08-17T00:00:00.000Z 200"]);
  });
});
