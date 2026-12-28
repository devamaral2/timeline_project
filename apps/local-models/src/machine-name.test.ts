import { expect, it } from "vitest";
import { MACHINE_NAME_PATTERN, MAX_MACHINE_NAME } from "@repo/contracts";
import { machineName } from "./machine-name";

it.each([
  ["oficina", "ana", "oficina (modelos)"],
  ["ana-oficina.casa.lan", "ana", "oficina (modelos)"],
  ["ANA", "ana", "Meu computador (modelos)"],
  ["arch-laptop", "al", "arch-laptop (modelos)"],
  ["al-laptop", "al", "laptop (modelos)"],
  ["", "", "Meu computador (modelos)"],
])("o computador %j da pessoa %j entra como %j", (host, user, name) => {
  expect(machineName(host, user)).toBe(name);
});

it("o nome sempre cabe no que o servidor aceita", () => {
  const name = machineName(`torre@${"x".repeat(80)}`, "ana");
  expect(name.length).toBeLessThanOrEqual(MAX_MACHINE_NAME);
  expect(name).toMatch(MACHINE_NAME_PATTERN);
});
