import { expect, test } from "vitest";
import { mealTaskName } from "./meal-name";

// America/Sao_Paulo e UTC-3 (sem horario de verao desde 2019): 15:00Z = 12:00 local.
const at = (utc: string) => mealTaskName(new Date(`2026-10-25T${utc}:00Z`));

test("o nome da refeicao sai da hora do dia no fuso de Sao Paulo", () => {
  expect(at("05:00")).toBe("Jantar"); // 02:00
  expect(at("07:00")).toBe("Desjejum"); // 04:00
  expect(at("10:00")).toBe("Café da manhã"); // 07:00
  expect(at("14:00")).toBe("Colação"); // 11:00
  expect(at("15:00")).toBe("Almoço"); // 12:00
  expect(at("19:00")).toBe("Lanche da tarde"); // 16:00
  expect(at("23:30")).toBe("Jantar"); // 20:30
});
