import { expect, test } from "vitest";
import { isScheduledRun, isScheduledTask, scheduledRunStatusName, scheduledTaskStatusName } from "./scheduled-task";

test("the kind tells the scheduled task from its runs", () => {
  expect(isScheduledTask({ kind: "cron" })).toBe(true);
  expect(isScheduledTask({ kind: "cron_run" })).toBe(false);
  expect(isScheduledRun({ kind: "cron_run" })).toBe(true);
  expect(isScheduledRun({ kind: "cron" })).toBe(false);
  expect(isScheduledRun({ kind: "request" })).toBe(false);
});

test("the task and its runs have their own status names", () => {
  expect(scheduledTaskStatusName("preparing")).toBe("Aguardando execução");
  expect(scheduledTaskStatusName("queued")).toBe("Aguardando próxima execução");
  expect(scheduledTaskStatusName("running")).toBe("Em execução");
  expect(scheduledRunStatusName("queued")).toBe("Aguardando execução");
  expect(scheduledRunStatusName("completed")).toBe("Concluída");
  expect(scheduledRunStatusName("failed")).toBe("Falhou");
});
