import { expect, test } from "vitest";
import {
  defaultSchedule,
  isScheduledRun,
  isScheduledTask,
  nextRuns,
  type Schedule,
  scheduledRunStatusName,
  scheduledTaskStatusName,
  scheduleError,
  scheduleLabel,
} from "./scheduled-task";

// Segunda-feira, 7 de dezembro de 2026, 10:00 no fuso de quem roda.
const NOW = new Date(2026, 11, 7, 10, 0);

function schedule(patch: Partial<Schedule>): Schedule {
  return { ...defaultSchedule(NOW), ...patch };
}

function runs(patch: Partial<Schedule>, count = 3): string[] {
  return nextRuns(schedule(patch), NOW, count).map(
    (run) => `${run.getDate()}/${run.getMonth() + 1} ${String(run.getHours()).padStart(2, "0")}:${String(run.getMinutes()).padStart(2, "0")}`,
  );
}

test("the scheduled task is the cron without a parent; each run is a cron subtask", () => {
  expect(isScheduledTask({ kind: "cron" })).toBe(true);
  expect(isScheduledTask({ kind: "cron", parentTaskId: "a" })).toBe(false);
  expect(isScheduledRun({ kind: "cron", parentTaskId: "a" })).toBe(true);
  expect(isScheduledRun({ kind: "request", parentTaskId: "a" })).toBe(false);
});

test("the task and its runs have their own status names", () => {
  expect(scheduledTaskStatusName("preparing")).toBe("Aguardando execução");
  expect(scheduledTaskStatusName("queued")).toBe("Aguardando próxima execução");
  expect(scheduledTaskStatusName("running")).toBe("Em execução");
  expect(scheduledRunStatusName("queued")).toBe("Aguardando execução");
  expect(scheduledRunStatusName("completed")).toBe("Concluída");
  expect(scheduledRunStatusName("failed")).toBe("Falhou");
});

test("a daily schedule starts tomorrow when today's time has passed", () => {
  expect(runs({})).toEqual(["8/12 07:00", "9/12 07:00", "10/12 07:00"]);
});

test("every N hours keeps the minute and repeats within the day", () => {
  expect(runs({ frequency: "hourly", interval: 6, time: "01:30" })).toEqual(["7/12 13:30", "7/12 19:30", "8/12 01:30"]);
});

test("a weekly schedule follows the chosen days and skips weeks", () => {
  // Segunda e quinta, semana sim, semana não.
  expect(runs({ frequency: "weekly", weekdays: 0b0010010, interval: 2 })).toEqual(["10/12 07:00", "21/12 07:00", "24/12 07:00"]);
});

test("a monthly schedule skips the months without that day", () => {
  expect(runs({ frequency: "monthly", monthDay: 31 }, 2)).toEqual(["31/12 07:00", "31/1 07:00"]);
});

test("a one-off that already passed has no next run", () => {
  expect(runs({ mode: "once", date: "2026-12-07", time: "09:00" })).toEqual([]);
  expect(runs({ mode: "once", date: "2026-12-07", time: "11:00" })).toEqual(["7/12 11:00"]);
});

test("a cron expression takes lists, ranges, steps and the day-or-weekday rule", () => {
  expect(runs({ mode: "cron", expression: "*/30 11 * * 1-5" })).toEqual(["7/12 11:00", "7/12 11:30", "8/12 11:00"]);
  // Dia 10 do mês ou domingo.
  expect(runs({ mode: "cron", expression: "0 8 10 * 7" })).toEqual(["10/12 08:00", "13/12 08:00", "20/12 08:00"]);
});

test("an invalid expression is refused and has no runs", () => {
  for (const expression of ["", "* * * *", "61 * * * *", "0 7 * * seg", "5-1 * * * *", "*/0 * * * *"]) {
    expect(scheduleError(schedule({ mode: "cron", expression }))).not.toBeNull();
  }
  expect(runs({ mode: "cron", expression: "* * * *" })).toEqual([]);
});

test("the label says the rule in one line", () => {
  expect(scheduleLabel(schedule({}))).toBe("Todo dia · 07:00");
  expect(scheduleLabel(schedule({ frequency: "weekly" }))).toBe("Dias úteis · 07:00");
  expect(scheduleLabel(schedule({ frequency: "weekly", weekdays: 0b0001010 }))).toBe("Seg, qua · 07:00");
  expect(scheduleLabel(schedule({ frequency: "hourly", interval: 2 }))).toBe("A cada 2 horas");
  expect(scheduleLabel(schedule({ mode: "cron" }))).toBe("cron 0 7 * * 1-5");
});
