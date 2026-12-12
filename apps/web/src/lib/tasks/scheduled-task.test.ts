import { expect, test } from "vitest";
import { isScheduledTask, scheduledRunStatusName, scheduledTaskStatusName } from "./scheduled-task";

test("the kind tells the scheduled task from a conversation", () => {
  expect(isScheduledTask({ kind: "cron" })).toBe(true);
  expect(isScheduledTask({ kind: "chat" })).toBe(false);
});

test("the task and its runs have their own status names", () => {
  expect(scheduledTaskStatusName("preparing")).toBe("Aguardando execução");
  expect(scheduledTaskStatusName("queued")).toBe("Aguardando próxima execução");
  expect(scheduledTaskStatusName("running")).toBe("Em execução");
  expect(scheduledRunStatusName("queued")).toBe("Aguardando execução");
  expect(scheduledRunStatusName("completed")).toBe("Concluída");
  expect(scheduledRunStatusName("failed")).toBe("Falhou");
});
