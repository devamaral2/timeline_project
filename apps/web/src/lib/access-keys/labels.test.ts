import { expect, test } from "vitest";
import { expiryFrom, expiryLabel, isExpired, lastUsedLabel, waitLabel } from "./labels";

const now = new Date(2026, 11, 21, 12, 0);
const at = (...parts: [number, number, number, number?, number?]) => new Date(...parts).toISOString();

test("validade: não vence, vale até e vencida", () => {
  expect(expiryLabel(null, now)).toBe("Não vence");
  expect(expiryLabel(at(2027, 0, 20, 9), now)).toBe("Vale até 20/01/2027");
  expect(expiryLabel(at(2026, 11, 1, 9), now)).toBe("Vencida em 01/12/2026");
  expect(isExpired(null, now)).toBe(false);
  expect(isExpired(now.toISOString(), now)).toBe(true);
});

test("último uso: nunca usada ou o dia e a hora", () => {
  expect(lastUsedLabel(null)).toBe("Nunca usada");
  expect(lastUsedLabel(at(2026, 11, 21, 14, 30))).toBe("Último uso: 21/12/2026 às 14:30");
});

test("a validade escolhida vira uma data a partir de agora; sem dias, nenhuma", () => {
  expect(expiryFrom(null, now)).toBeUndefined();
  expect(expiryFrom(30, now)).toBe(new Date(now.getTime() + 30 * 86_400_000).toISOString());
});

test("a espera do limite de criação, em minutos", () => {
  expect(waitLabel(null)).toBe("um pouco");
  expect(waitLabel(20)).toBe("1 minuto");
  expect(waitLabel(61)).toBe("2 minutos");
  expect(waitLabel(3600)).toBe("60 minutos");
});
