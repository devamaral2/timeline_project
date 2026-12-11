import { describe, expect, test } from "vitest";
import { TaskValidationError } from "../errors/task.errors";
import { Task } from "./task.entity";

const startedAt = new Date("2026-08-31T12:00:00.000Z");
const base = { userId: "user-1", name: "Planejamento", startedAt };

describe("a proveniencia e a chave de idempotencia da tarefa", () => {
  test("uma tarefa de pessoa nasce sem as duas", () => {
    const task = Task.create(base);

    expect(task.createdByRunId).toBeUndefined();
    expect(task.idempotencyKey).toBeUndefined();
  });

  test("a execucao que criou e a chave ficam na tarefa e sobrevivem a uma revisao e a situacao", () => {
    const created = Task.create({ ...base, createdByRunId: "run-1", idempotencyKey: "run-1:call-1" });

    const revised = created.revise({ name: "Outro nome" });

    expect(created.createdByRunId).toBe("run-1");
    expect(created.idempotencyKey).toBe("run-1:call-1");
    expect(revised.createdByRunId).toBe("run-1");
    expect(revised.idempotencyKey).toBe("run-1:call-1");
  });

  test("a tarefa de agente concluida guarda a proveniencia ao receber uma situacao", () => {
    const created = Task.create({
      userId: "user-1", name: "Pedido", actor: "agent", kind: "request", status: "completed",
      createdByRunId: "run-9", idempotencyKey: "k",
    });

    const reviewed = created.withSituation("reviewed");

    expect(reviewed.createdByRunId).toBe("run-9");
    expect(reviewed.idempotencyKey).toBe("k");
  });

  test("ao ler uma tarefa gravada os dois campos voltam como foram gravados", () => {
    const task = Task.rehydrate({
      ...base, id: "t1", actor: "human", kind: "common", revision: 1,
      createdAt: startedAt, updatedAt: startedAt, createdByRunId: "run-2", idempotencyKey: "k2",
    });

    expect(task.createdByRunId).toBe("run-2");
    expect(task.idempotencyKey).toBe("k2");
  });

  test.each([
    ["createdByRunId", ""],
    ["createdByRunId", "   "],
    ["createdByRunId", "x".repeat(201)],
    ["idempotencyKey", ""],
    ["idempotencyKey", "x".repeat(201)],
  ] as const)("recusa %s com o valor %j", (field, value) => {
    expect(() => Task.create({ ...base, [field]: value })).toThrow(TaskValidationError);
  });
});
