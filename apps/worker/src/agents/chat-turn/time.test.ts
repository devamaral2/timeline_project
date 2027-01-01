import { expect, test } from "vitest";
import { calendarLine } from "./time";

test("os dias ja contados valem no fuso da pessoa, ate perto da meia-noite de um fim de ano", () => {
  // 31/12/2026, 23h30 em Sao Paulo; em UTC ja e dia 1.
  const line = calendarLine(new Date("2027-01-01T02:30:00.000Z"));
  expect(line).toContain("ontem (quarta-feira) = 2026-12-30; hoje (quinta-feira) = 2026-12-31; amanhã (sexta-feira) = 2027-01-01; sábado = 2027-01-02");
  expect(line).toContain("quinta-feira = 2027-01-07.");
});
