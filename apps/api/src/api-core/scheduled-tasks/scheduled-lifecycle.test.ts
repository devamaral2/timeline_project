import { expect, test, vi } from "vitest";
import { RunDueScheduledTasksUseCase } from "./scheduled-lifecycle";

test("a tarefa que falha ao disparar é avisada e não segura as outras", async () => {
  const now = new Date("2099-03-02T10:00:00.000Z");
  const started: string[] = [];
  const logger = { warn: vi.fn(), error: vi.fn() };
  const sweep = new RunDueScheduledTasksUseCase({
    dueTasks: async () => [{ id: "quebrada", userId: "ana" }, { id: "boa", userId: "bia" }],
    startDueRun: async (taskId) => {
      if (taskId === "quebrada") throw new Error("banco ocupado");
      started.push(taskId);
      return { outcome: "started", runId: "execucao" };
    },
  }, logger, () => now);

  await sweep.execute();

  expect(started).toEqual(["boa"]);
  expect(logger.warn).toHaveBeenCalledWith("Scheduled task quebrada did not start: banco ocupado");
});
