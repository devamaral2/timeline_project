import type { Schedule } from "@repo/contracts";
import { describe, expect, test } from "vitest";
import { defaultSchedule, nextRuns, scheduleError, scheduleLabel, scheduleProblem } from "./schedule";

const SAO_PAULO = "America/Sao_Paulo";
/** America/Sao_Paulo nao tem horario de verao desde 2019: as viradas se testam num fuso que ainda tem. */
const NEW_YORK = "America/New_York";

// Segunda-feira, 7 de dezembro de 2026, 10:00 em Sao Paulo.
const NOW = new Date("2026-12-07T10:00:00-03:00");

function schedule(patch: Partial<Schedule>): Schedule {
  return { ...defaultSchedule(NOW, SAO_PAULO), ...patch };
}

/** As proximas execucoes como "dia/mes hora:minuto" no relogio do fuso do agendamento. */
function runs(patch: Partial<Schedule>, count = 3): string[] {
  const rule = schedule(patch);
  const wallClock = new Intl.DateTimeFormat("pt-BR", {
    timeZone: rule.timeZone,
    day: "numeric",
    month: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return nextRuns(rule, NOW, count).map((run) => {
    const parts = new Map(wallClock.formatToParts(run).map((part) => [part.type, part.value]));
    return `${Number(parts.get("day"))}/${Number(parts.get("month"))} ${parts.get("hour")}:${parts.get("minute")}`;
  });
}

function instants(patch: Partial<Schedule>, from: string, count: number): string[] {
  return nextRuns(schedule({ timeZone: NEW_YORK, date: "2027-01-01", ...patch }), new Date(from), count).map((run) => run.toISOString());
}

test("the default schedule is every day at 07:00, counted from today in the given zone", () => {
  // 02:00 UTC do dia 8 ainda e dia 7 em Sao Paulo.
  expect(defaultSchedule(new Date("2026-12-08T02:00:00Z"), SAO_PAULO)).toEqual({
    mode: "repeat",
    date: "2026-12-07",
    time: "07:00",
    frequency: "daily",
    interval: 1,
    weekdays: 0b0111110,
    monthDay: 7,
    expression: "0 7 * * 1-5",
    timeZone: SAO_PAULO,
  });
});

test("a daily schedule starts tomorrow when today's time has passed", () => {
  expect(runs({})).toEqual(["8/12 07:00", "9/12 07:00", "10/12 07:00"]);
});

test("the same wall clock is another instant in another zone", () => {
  expect(nextRuns(schedule({}), NOW, 1)[0]?.toISOString()).toBe("2026-12-08T10:00:00.000Z");
  expect(nextRuns(schedule({ timeZone: "Asia/Tokyo" }), NOW, 1)[0]?.toISOString()).toBe("2026-12-07T22:00:00.000Z");
});

test("every N hours keeps the minute and repeats within the day", () => {
  expect(runs({ frequency: "hourly", interval: 6, time: "01:30" })).toEqual(["7/12 13:30", "7/12 19:30", "8/12 01:30"]);
});

test("every N hours counts continuously across days, from the date and time of the schedule", () => {
  // De 5 em 5 horas a partir das 07:00 de hoje: depois das 22:00 vem as 03:00, e nao as 02:00.
  expect(runs({ frequency: "hourly", interval: 5, time: "07:00" }, 5)).toEqual([
    "7/12 12:00", "7/12 17:00", "7/12 22:00", "8/12 03:00", "8/12 08:00",
  ]);
  // De 23 em 23 horas ha um intervalo so de 23, nunca 00:00 e 23:00 no mesmo dia.
  expect(runs({ frequency: "hourly", interval: 23, time: "00:00" })).toEqual(["7/12 23:00", "8/12 22:00", "9/12 21:00"]);
  // A ancora fica no passado: a conta segue dela, e nao recomeca hoje. De 1/12 07:00 sao 150 horas ate hoje as 13:00.
  expect(runs({ frequency: "hourly", interval: 5, time: "07:00", date: "2026-12-01" })).toEqual([
    "7/12 13:00", "7/12 18:00", "7/12 23:00",
  ]);
});

test("every N hours does not start before its anchor, like the other repetitions", () => {
  expect(runs({ frequency: "hourly", interval: 5, time: "14:00", date: "2027-03-10" })).toEqual([
    "10/3 14:00", "10/3 19:00", "11/3 00:00",
  ]);
});

test("a weekly schedule follows the chosen days and skips weeks", () => {
  // Segunda e quinta, semana sim, semana nao.
  expect(runs({ frequency: "weekly", weekdays: 0b0010010, interval: 2 })).toEqual(["10/12 07:00", "21/12 07:00", "24/12 07:00"]);
});

test("a monthly schedule skips the months without that day", () => {
  expect(runs({ frequency: "monthly", monthDay: 31 }, 2)).toEqual(["31/12 07:00", "31/1 07:00"]);
});

test("a monthly schedule or an expression whose next turn is years away is still found", () => {
  const years = (patch: Partial<Schedule>, from: string, count: number) =>
    nextRuns(schedule(patch), new Date(from), count).map((run) => run.toISOString().slice(0, 10));
  // A cada 30 meses de fevereiro de 2026: agosto de 2028 e, como fevereiro de 2031 nao tem dia 31, agosto de 2033.
  expect(years({ frequency: "monthly", interval: 30, monthDay: 31, date: "2026-02-01" }, "2028-08-31T12:00:00Z", 2))
    .toEqual(["2033-08-31", "2038-08-31"]);
  // A cada 36 meses de fevereiro, dia 29: so os anos bissextos da serie.
  expect(years({ frequency: "monthly", interval: 36, monthDay: 29, date: "2027-02-01" }, "2027-01-01T00:00:00Z", 2))
    .toEqual(["2036-02-29", "2048-02-29"]);
  // 2100 nao e bissexto: oito anos entre um 29 de fevereiro e o seguinte.
  expect(years({ mode: "cron", expression: "0 7 29 2 *" }, "2096-03-01T00:00:00Z", 1)).toEqual(["2104-02-29"]);
  // E o que nunca cai continua sem vez nenhuma.
  expect(years({ frequency: "monthly", interval: 12, monthDay: 31, date: "2026-04-01" }, "2026-01-01T00:00:00Z", 1)).toEqual([]);
  expect(years({ mode: "cron", expression: "0 7 31 2 *" }, "2026-01-01T00:00:00Z", 1)).toEqual([]);
});

test("a repetition does not start before its anchor day", () => {
  expect(runs({ date: "2027-03-10", interval: 2 }, 2)).toEqual(["10/3 07:00", "12/3 07:00"]);
});

test("a one-off that already passed has no next run", () => {
  expect(runs({ mode: "once", date: "2026-12-07", time: "09:00" })).toEqual([]);
  expect(runs({ mode: "once", date: "2026-12-07", time: "11:00" })).toEqual(["7/12 11:00"]);
});

test("a one-off years ahead is still found", () => {
  expect(nextRuns(schedule({ mode: "once", date: "2033-05-02" }), NOW, 3).map((run) => run.toISOString())).toEqual(["2033-05-02T10:00:00.000Z"]);
});

test("a cron expression takes lists, ranges, steps and the day-or-weekday rule", () => {
  expect(runs({ mode: "cron", expression: "*/30 11 * * 1-5" })).toEqual(["7/12 11:00", "7/12 11:30", "8/12 11:00"]);
  // Dia 10 do mes ou domingo.
  expect(runs({ mode: "cron", expression: "0 8 10 * 7" })).toEqual(["10/12 08:00", "13/12 08:00", "20/12 08:00"]);
});

describe("invalid schedules", () => {
  test("an invalid cron expression is refused and has no runs", () => {
    for (const expression of ["", "* * * *", "* * * * * *", "61 * * * *", "* 24 * * *", "0 0 0 * *", "0 7 * * seg", "5-1 * * * *", "*/0 * * * *"]) {
      expect(scheduleError(schedule({ mode: "cron", expression })), expression).toBe("Use cinco campos: minuto, hora, dia, mês e dia da semana.");
      expect(nextRuns(schedule({ mode: "cron", expression }), NOW, 3), expression).toEqual([]);
    }
  });

  test("each missing or impossible field says what is wrong", () => {
    const cases: [Partial<Schedule>, string][] = [
      [{ time: "" }, "Informe a hora."],
      [{ time: "25:00" }, "Informe a hora."],
      [{ mode: "once", date: "" }, "Informe a data."],
      [{ mode: "once", date: "2027-02-30" }, "Informe a data."],
      [{ interval: 0 }, "O intervalo começa em 1."],
      [{ interval: 1.5 }, "O intervalo começa em 1."],
      [{ frequency: "hourly", interval: 24 }, "Use até 23 horas."],
      [{ frequency: "weekly", weekdays: 0 }, "Escolha um dia da semana."],
      [{ frequency: "monthly", monthDay: 32 }, "O dia vai de 1 a 31."],
      [{ timeZone: "" }, "Fuso horário inválido."],
      [{ timeZone: "Marte/Olympus" }, "Fuso horário inválido."],
      [{ mode: "cron", timeZone: "Marte/Olympus" }, "Fuso horário inválido."],
    ];
    for (const [patch, message] of cases) {
      expect(scheduleError(schedule(patch)), JSON.stringify(patch)).toBe(message);
      expect(nextRuns(schedule(patch), NOW, 3), JSON.stringify(patch)).toEqual([]);
    }
    expect(scheduleError(schedule({}))).toBeNull();
  });

  test("an interval too long to be found again is refused", () => {
    expect(scheduleError(schedule({ frequency: "daily", interval: 366 }))).toBe("Use até 365 dias.");
    expect(scheduleError(schedule({ frequency: "weekly", interval: 53 }))).toBe("Use até 52 semanas.");
    expect(scheduleError(schedule({ frequency: "monthly", interval: 37 }))).toBe("Use até 36 meses.");
  });
});

describe("what stops a schedule from being saved", () => {
  const problem = (patch: Partial<Schedule>) => scheduleProblem(schedule(patch), NOW);
  const TOO_OFTEN = "Deixe pelo menos 15 minutos entre uma execução e outra.";

  test("a missing field comes first, with the same sentence", () => {
    expect(problem({ time: "" })).toBe("Informe a hora.");
  });

  test("a cron expression cannot run less than 15 minutes apart, within the hour or across hours and days", () => {
    // 07:50 e 08:00; 23:55 e 00:05 do dia seguinte; e o mesmo so na virada de 31 para 1.
    for (const expression of ["* * * * *", "*/10 * * * *", "0,10 7 * * *", "0,50 7,8 * * *", "5,55 0,23 * * *", "5,55 0,23 31,1 * *"]) {
      expect(problem({ mode: "cron", expression }), expression).toBe(TOO_OFTEN);
    }
  });

  test("a cron expression 15 minutes apart or more is accepted", () => {
    // O ultimo so vira 10 minutos se dois dias seguidos casassem, e segunda e quinta nunca sao seguidas.
    for (const expression of ["*/15 * * * *", "0,15 7 * * *", "50 7,8 * * *", "5,55 0,23 * * 1,4", "0 7 * * 1-5"]) {
      expect(problem({ mode: "cron", expression }), expression).toBeNull();
    }
  });

  test("a one-off in the past and a rule that never lands on a day are refused", () => {
    expect(problem({ mode: "once", date: "2026-12-07", time: "09:00" })).toBe("Esse horário já passou.");
    expect(problem({ mode: "once", date: "2026-12-07", time: "11:00" })).toBeNull();
    expect(problem({ mode: "cron", expression: "0 7 30 2 *" })).toBe("Esse agendamento nunca vai rodar.");
  });
});

// Em Nova York, 2027: o relogio salta de 02:00 para 03:00 em 14/3 (07:00Z) e volta de 02:00 para 01:00 em 7/11 (06:00Z).
describe("daylight saving time", () => {
  test("07:00 stays 07:00 on both sides of the change", () => {
    expect(instants({ time: "07:00" }, "2027-03-13T00:00:00Z", 3)).toEqual([
      "2027-03-13T12:00:00.000Z",
      "2027-03-14T11:00:00.000Z",
      "2027-03-15T11:00:00.000Z",
    ]);
  });

  test("a time the clock skips runs right after the jump, once", () => {
    expect(instants({ time: "02:30" }, "2027-03-13T12:00:00Z", 2)).toEqual([
      // 03:30 no relogio.
      "2027-03-14T07:30:00.000Z",
      "2027-03-15T06:30:00.000Z",
    ]);
  });

  test("the skipped hour does not make an hourly rule run twice at the same instant", () => {
    expect(instants({ frequency: "hourly", time: "00:30" }, "2027-03-14T05:00:00Z", 4)).toEqual([
      "2027-03-14T05:30:00.000Z",
      "2027-03-14T06:30:00.000Z",
      "2027-03-14T07:30:00.000Z",
      "2027-03-14T08:30:00.000Z",
    ]);
  });

  test("the runs of the skipped hour come out in order and without repeats", () => {
    // Todo 14 de marco, as 02:10, 02:50, 03:10 e 03:50; em 2027 as 02h nao existem.
    expect(instants({ mode: "cron", expression: "10,50 2,3 14 3 *" }, "2027-03-13T00:00:00Z", 4)).toEqual([
      "2027-03-14T07:10:00.000Z",
      "2027-03-14T07:50:00.000Z",
      "2028-03-14T06:10:00.000Z",
      "2028-03-14T06:50:00.000Z",
    ]);
  });

  test("a time the clock repeats runs only the first time", () => {
    expect(instants({ time: "01:30" }, "2027-11-06T12:00:00Z", 2)).toEqual([
      "2027-11-07T05:30:00.000Z",
      "2027-11-08T06:30:00.000Z",
    ]);
    // Entre as duas passagens das 01:30, a proxima ja e a do dia seguinte.
    expect(instants({ time: "01:30" }, "2027-11-07T05:45:00Z", 1)).toEqual(["2027-11-08T06:30:00.000Z"]);
  });
});

test("the label says the rule in one line", () => {
  expect(scheduleLabel(schedule({}))).toBe("Todo dia · 07:00");
  expect(scheduleLabel(schedule({ interval: 3 }))).toBe("A cada 3 dias · 07:00");
  expect(scheduleLabel(schedule({ frequency: "weekly" }))).toBe("Dias úteis · 07:00");
  expect(scheduleLabel(schedule({ frequency: "weekly", weekdays: 0b0001010 }))).toBe("Seg, qua · 07:00");
  expect(scheduleLabel(schedule({ frequency: "monthly", monthDay: 5 }))).toBe("Dia 5 de cada mês · 07:00");
  expect(scheduleLabel(schedule({ frequency: "hourly", interval: 2 }))).toBe("A cada 2 horas");
  expect(scheduleLabel(schedule({ mode: "once", date: "2026-12-10" }))).toBe("Uma vez, 10 dez · 07:00");
  expect(scheduleLabel(schedule({ mode: "cron" }))).toBe("cron 0 7 * * 1-5");
});
