import type { AgentSchedule } from "@repo/agents/store";
import type { Schedule } from "@repo/contracts";
import { describe, expect, test, vi } from "vitest";
import { createAdvance } from "./advance";

const SAO_PAULO = "America/Sao_Paulo";
/** America/Sao_Paulo nao tem horario de verao desde 2019: as viradas se testam num fuso que ainda tem (como no `@repo/timeline`). */
const NEW_YORK = "America/New_York";

const rule = (patch: Partial<Schedule>): Schedule => ({
  mode: "repeat",
  date: "2026-01-01",
  time: "07:00",
  frequency: "daily",
  interval: 1,
  weekdays: 0b1111111,
  monthDay: 1,
  expression: "0 7 * * 1-5",
  timeZone: SAO_PAULO,
  ...patch,
});

const stored = (schedule: unknown): AgentSchedule => ({
  agentId: "a1",
  userId: "u1",
  projectId: null,
  schedule,
  nextRunAt: null,
  enabled: true,
  retryAt: null,
  attempt: 0,
  lastRunId: null,
  lastRunAt: null,
  meta: {}, origin: "person",
  createdAt: new Date(0),
  updatedAt: new Date(0),
});

const warn = vi.fn();
const advance = createAdvance({ warn, error: warn });

const next = (patch: Partial<Schedule>, now: string) => advance(stored(rule(patch)), new Date(now))?.toISOString() ?? null;

describe("o proximo instante vem da regra do @repo/timeline", () => {
  test("todo dia as 07:00 de Sao Paulo: o primeiro depois de agora", () => {
    expect(next({}, "2026-12-11T09:00:00Z")).toBe("2026-12-11T10:00:00.000Z");
    expect(next({}, "2026-12-11T10:00:00Z")).toBe("2026-12-12T10:00:00.000Z");
  });

  test("horarios perdidos viram um so: conta a partir de agora, nao do instante que venceu", () => {
    // O agendamento devia ter rodado 10, 11 e 12 as 07:00; agora e 13 de manha cedo.
    expect(next({}, "2026-12-13T05:00:00Z")).toBe("2026-12-13T10:00:00.000Z");
  });

  test("a expressao cron", () => {
    expect(next({ mode: "cron", expression: "30 9 * * 1-5" }, "2026-12-11T13:00:00Z")).toBe("2026-12-14T12:30:00.000Z");
  });

  test("a de uma unica vez nao tem proximo depois que disparou", () => {
    expect(next({ mode: "once", date: "2026-12-11", time: "07:00" }, "2026-12-11T10:00:01Z")).toBeNull();
  });
});

describe("a virada do horario de verao", () => {
  test("07:00 continua 07:00 do relogio dos dois lados da virada", () => {
    expect(next({ timeZone: NEW_YORK, date: "2027-01-01" }, "2027-03-13T12:30:00Z")).toBe("2027-03-14T11:00:00.000Z");
    expect(next({ timeZone: NEW_YORK, date: "2027-01-01" }, "2027-03-14T11:00:00Z")).toBe("2027-03-15T11:00:00.000Z");
  });

  test("a hora que o relogio pula roda logo depois do salto, uma vez", () => {
    // 02:30 nao existe em 14 de marco de 2027; roda as 03:30 (07:30Z) e no dia seguinte volta as 02:30.
    expect(next({ timeZone: NEW_YORK, date: "2027-01-01", time: "02:30" }, "2027-03-13T12:00:00Z")).toBe("2027-03-14T07:30:00.000Z");
    expect(next({ timeZone: NEW_YORK, date: "2027-01-01", time: "02:30" }, "2027-03-14T07:30:00Z")).toBe("2027-03-15T06:30:00.000Z");
  });

  test("a hora que o relogio repete roda so na primeira passagem", () => {
    // 01:30 acontece duas vezes em 7 de novembro de 2027 (05:30Z e 06:30Z): so a primeira conta.
    expect(next({ timeZone: NEW_YORK, date: "2027-01-01", time: "01:30" }, "2027-11-06T12:00:00Z")).toBe("2027-11-07T05:30:00.000Z");
    expect(next({ timeZone: NEW_YORK, date: "2027-01-01", time: "01:30" }, "2027-11-07T05:45:00Z")).toBe("2027-11-08T06:30:00.000Z");
  });

  test("a execucao que venceu na hora repetida avanca por cima da segunda passagem", () => {
    // Claim as 05:30Z (primeira 01:30): o proximo e o do dia seguinte, nao as 06:30Z.
    expect(next({ timeZone: NEW_YORK, date: "2027-01-01", time: "01:30" }, "2027-11-07T05:30:00Z")).toBe("2027-11-08T06:30:00.000Z");
  });
});

test("um agendamento ilegivel nao derruba o claim das outras tarefas: sem proximo instante, e avisa", () => {
  warn.mockClear();

  expect(advance(stored({ mode: "diario" }), new Date("2026-12-11T10:00:00Z"))).toBeNull();
  expect(advance(stored(rule({ timeZone: "Marte/Olimpo" })), new Date("2026-12-11T10:00:00Z"))).toBeNull();

  expect(warn).toHaveBeenCalledTimes(2);
  expect(warn.mock.calls[0]?.[0]).toMatch(/a1/);
});
