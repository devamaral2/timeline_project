import { describe, expect, test } from "vitest";
import { ProjectPlan } from "./project-plan";

const catalog = [
  { id: "p-0", name: "diario", personal: true },
  { id: "p-casa", name: "Casa Nova", personal: false },
  { id: "p-edu", name: "Educação", personal: false },
];

describe("ProjectPlan", () => {
  test("acha o projeto que existe sem distinguir caixa, acento nem o prefixo projeto", () => {
    const plan = new ProjectPlan(catalog);
    expect(plan.idOf("casa nova")).toBe("p-casa");
    expect(plan.idOf("projeto Educacao")).toBe("p-edu");
    expect(plan.idOf("Diário")).toBe("p-0");
    expect(plan.created).toEqual([]);
  });

  test("um nome novo vira um projeto so, com o nome como foi dito", () => {
    const plan = new ProjectPlan(catalog);
    const first = plan.idOf("  Viagem ao Chile ");
    expect(plan.idOf("viagem ao chile")).toBe(first);
    expect(plan.created).toEqual([{ id: first, name: "Viagem ao Chile", personal: false }]);
  });

  test("sem projeto dito nao ha projeto, e um nome grande demais e recusado", () => {
    const plan = new ProjectPlan(catalog);
    expect(plan.idOf(null)).toBeUndefined();
    expect(plan.idOf("   ")).toBeUndefined();
    expect(() => plan.idOf("x".repeat(61))).toThrow("at most 60");
  });
});

test("o projeto planejado e reconhecido pelo id, o do catalogo nao", () => {
  const plan = new ProjectPlan(catalog);
  const planned = plan.idOf("Viagem ao Chile") as string;
  expect(plan.isPlanned(planned)).toBe(true);
  expect(plan.isPlanned("p-casa")).toBe(false);
});
