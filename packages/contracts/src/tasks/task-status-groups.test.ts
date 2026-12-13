import { describe, expect, test } from "vitest";
import { countsAsDone, endsReminders, isClosedStatus } from "./task-status-groups";
import type { TaskStatus } from "./task-types";

const STATUSES: readonly (TaskStatus | undefined)[] = [undefined, "todo", "toDefine", "doing", "inHold", "done", "cancel", "missed"];

describe("perguntas sobre o status da tarefa de pessoa", () => {
  test.each(STATUSES.map((status) => [status] as const))("%s", (status) => {
    expect(endsReminders(status)).toBe(status === "done" || status === "cancel");
    expect(isClosedStatus(status)).toBe(["done", "cancel", "missed"].includes(status ?? ""));
    expect(countsAsDone(status)).toBe(status === "done");
  });

  test("sem status a tarefa e de referencia: nada nela esta fechado nem feito", () => {
    expect([endsReminders(undefined), isClosedStatus(undefined), countsAsDone(undefined)]).toEqual([false, false, false]);
  });
});
